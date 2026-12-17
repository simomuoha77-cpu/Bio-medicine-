import { Hono } from "hono";
import { adminAuth, signJwt, hashPassword, verifyPassword, rateLimit, logActivity } from "../lib/auth.js";
import { sendBroadcast, announcementMail } from "../lib/mail.js";
import { putUpload, deleteKey, maxUploadBytes } from "../lib/r2.js";
import { newId, nowIso, safeEqual, clientIp } from "../lib/util.js";
import { readApkInfo } from "./library.js";

const admin = new Hono();

// ───────── Upload limits ─────────
// Free KV storage allows 24 MB per file; with an R2 bucket bound the limit is 60 MB
// (multipart bodies are buffered in Worker memory, so keep headroom).
const MAX_THUMB = 5 * 1024 * 1024;
const FILE_TYPES = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first())?.value ?? null;
const putSetting = (db, key, value) =>
  db.prepare("INSERT INTO settings (key, value, updatedAt) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt").bind(key, String(value), nowIso());
const likeEscape = (s) => String(s).replace(/[\\%_]/g, (m) => "\\" + m);

// ───────── Admin sign-in (fails closed: no built-in default credentials) ─────────
admin.post("/api/mbx9k/auth", async (c) => {
  const { email, password, secretKey } = await c.req.json().catch(() => ({}));
  const env = c.env;
  if (!env.ADMIN_EMAIL || !env.ADMIN_SECRET || !env.JWT_SECRET) return c.json({ success: false, message: "Admin is not configured" }, 503);

  const rl = await rateLimit(c, `admin:${clientIp(c)}`, 8, 900);
  if (rl.limited) return c.json({ success: false, message: "Too many attempts. Try again later." }, 429);

  const denied = () => c.json({ success: false, message: "Access denied" }, 401);
  if (!safeEqual(secretKey, env.ADMIN_SECRET)) return denied();
  if (!safeEqual(String(email || "").toLowerCase(), env.ADMIN_EMAIL.toLowerCase())) return denied();

  const stored = await getSetting(env.DB, "admin_password"); // hashed, set via "Change password"
  const ok = stored ? (await verifyPassword(String(password || ""), stored)).ok : safeEqual(password, env.ADMIN_PASSWORD || "\u0000");
  if (!ok) return denied();

  const token = await signJwt({ sub: "admin001", role: "admin" }, env.JWT_SECRET, 12 * 3600);
  await logActivity(env.DB, "admin_login", `Admin login: ${email}`);
  return c.json({ success: true, token, admin: { id: "admin001", username: "SuperAdmin", email, role: "superadmin" } });
});

const A = "/api/mbx9k";
admin.use(`${A}/*`, async (c, next) => (c.req.path === `${A}/auth` ? next() : adminAuth(c, next)));

// ───────── Dashboard stats ─────────
admin.get(`${A}/stats`, async (c) => {
  const db = c.env.DB;
  const [t, topPdfs, recent, ai] = await Promise.all([
    db.prepare(`SELECT (SELECT COUNT(*) FROM pdfs) AS totalPdfs, (SELECT COUNT(*) FROM users) AS totalUsers,
      (SELECT COUNT(*) FROM users WHERE status='active') AS activeUsers, (SELECT COUNT(*) FROM categories) AS totalCats,
      (SELECT COALESCE(SUM(downloads),0) FROM pdfs) AS totalDownloads, (SELECT COALESCE(SUM(fileSize),0) FROM pdfs) AS storageUsed`).first(),
    db.prepare("SELECT _id, title, downloads FROM pdfs ORDER BY downloads DESC LIMIT 5").all(),
    db.prepare("SELECT * FROM pdfs ORDER BY uploadedAt DESC LIMIT 5").all(),
    db.prepare("SELECT COUNT(*) AS n FROM ai_chats").first(),
  ]);
  return c.json({ success: true, stats: { ...t, topPdfs: topPdfs.results, recentUploads: recent.results, totalAiChats: ai.n } });
});

admin.get(`${A}/logs`, async (c) => {
  const limit = Math.min(500, parseInt(c.req.query("limit") || "100", 10) || 100);
  const type = c.req.query("type");
  const stmt = type
    ? c.env.DB.prepare("SELECT * FROM activity_logs WHERE type = ? ORDER BY timestamp DESC LIMIT ?").bind(type, limit)
    : c.env.DB.prepare("SELECT * FROM activity_logs ORDER BY timestamp DESC LIMIT ?").bind(limit);
  const { results } = await stmt.all();
  return c.json({ success: true, logs: results.map((l) => ({ ...l, details: safeParse(l.details) })) });
});
const safeParse = (t) => { try { return JSON.parse(t); } catch { return {}; } };

// ───────── PDFs ─────────
admin.post(`${A}/pdfs`, async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("pdf");
    const thumb = form.get("thumbnail");
    if (!(file instanceof File) || !file.size) return c.json({ success: false, message: "No file uploaded" });
    if (file.size > maxUploadBytes(c.env)) return c.json({ success: false, message: `File too large (max ${maxUploadBytes(c.env) / 1048576} MB)` });
    const title = String(form.get("title") || "").trim();
    const category = String(form.get("category") || "");
    if (!title || !category) return c.json({ success: false, message: "Title and category required" });

    const fileId = await putUpload(c.env, file);
    let thumbnailId = null;
    if (thumb instanceof File && thumb.size) {
      if (!IMAGE_TYPES.includes(thumb.type) || thumb.size > MAX_THUMB) {
        await deleteKey(c.env, fileId);
        return c.json({ success: false, message: "Thumbnail must be a JPG/PNG/WebP/GIF under 5 MB" });
      }
      thumbnailId = await putUpload(c.env, thumb);
    }
    const now = nowIso();
    const pdf = {
      _id: newId(), title, description: String(form.get("description") || ""), category,
      subject: String(form.get("subject") || ""), semester: String(form.get("semester") || ""), department: String(form.get("department") || ""),
      access: String(form.get("access") || "public"), price: parseFloat(form.get("price")) || 0,
      fileId, thumbnailId, filename: file.name, originalName: file.name, fileSize: file.size,
      fileType: FILE_TYPES[file.type] || "pdf", thumbnail: "", downloads: 0, views: 0, uploadedBy: "admin001", uploadedAt: now, updatedAt: now,
    };
    await insertPdf(c.env.DB, pdf);
    await logActivity(c.env.DB, "upload", `Uploaded: ${title}`, "admin001");
    return c.json({ success: true, pdf });
  } catch (err) {
    console.error("upload", err);
    return c.json({ success: false, message: err.message });
  }
});

const PDF_COLS = ["_id","title","description","category","subject","semester","department","access","price","fileId","thumbnailId","filename","originalName","fileSize","fileType","thumbnail","downloads","views","uploadedBy","uploadedAt","updatedAt"];
const insertPdf = (db, p) =>
  db.prepare(`INSERT INTO pdfs (${PDF_COLS.join(",")}) VALUES (${PDF_COLS.map(() => "?").join(",")})`).bind(...PDF_COLS.map((k) => p[k] ?? null)).run();

admin.get(`${A}/pdfs`, async (c) => {
  const { category, search, access } = c.req.query();
  const where = [], args = [];
  if (category) { where.push("category = ?"); args.push(category); }
  if (search) { where.push("title LIKE ? ESCAPE '\\'"); args.push(`%${likeEscape(search)}%`); }
  if (access) { where.push("access = ?"); args.push(access); }
  const { results } = await c.env.DB.prepare(`SELECT * FROM pdfs ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY uploadedAt DESC`).bind(...args).all();
  return c.json({ success: true, pdfs: results, total: results.length });
});

admin.put(`${A}/pdfs/:id`, async (c) => {
  try {
    const db = c.env.DB;
    const existing = await db.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(c.req.param("id")).first();
    if (!existing) return c.json({ success: false, message: "File not found" });
    const form = await c.req.formData();
    const g = (k, d = "") => (form.has(k) ? String(form.get(k)) : d);
    const next = {
      title: g("title", existing.title), description: g("description", existing.description), category: g("category", existing.category),
      access: g("access", existing.access), subject: g("subject", existing.subject), semester: g("semester", existing.semester),
      department: g("department", existing.department), price: parseFloat(form.get("price")) || 0, thumbnailId: existing.thumbnailId, updatedAt: nowIso(),
    };
    const thumb = form.get("thumbnail");
    if (thumb instanceof File && thumb.size) {
      if (!IMAGE_TYPES.includes(thumb.type) || thumb.size > MAX_THUMB) return c.json({ success: false, message: "Thumbnail must be a JPG/PNG/WebP/GIF under 5 MB" });
      await deleteKey(c.env, existing.thumbnailId);
      next.thumbnailId = await putUpload(c.env, thumb);
    }
    await db.prepare("UPDATE pdfs SET title=?, description=?, category=?, access=?, subject=?, semester=?, department=?, price=?, thumbnailId=?, updatedAt=? WHERE _id=?")
      .bind(next.title, next.description, next.category, next.access, next.subject, next.semester, next.department, next.price, next.thumbnailId, next.updatedAt, existing._id).run();
    await logActivity(db, "edit_pdf", `Updated: ${next.title}`, "admin001");
    return c.json({ success: true, pdf: { ...existing, ...next } });
  } catch (err) {
    return c.json({ success: false, message: err.message });
  }
});

admin.delete(`${A}/pdfs/:id`, async (c) => {
  const db = c.env.DB;
  const pdf = await db.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(c.req.param("id")).first();
  if (!pdf) return c.json({ success: false, message: "File not found" });
  await db.prepare("DELETE FROM pdfs WHERE _id = ?").bind(pdf._id).run();
  await Promise.all([deleteKey(c.env, pdf.fileId), deleteKey(c.env, pdf.thumbnailId)]);
  await logActivity(db, "delete_pdf", `Deleted: ${pdf.title}`, "admin001");
  return c.json({ success: true, message: "File deleted" });
});

// One file per request keeps memory use small (see uploadBulk() in the admin panel).
admin.post(`${A}/pdfs/bulk-item`, async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("pdf");
    if (!(file instanceof File) || !file.size) return c.json({ success: false, message: "No file" });
    if (file.size > maxUploadBytes(c.env)) return c.json({ success: false, message: `File too large (max ${maxUploadBytes(c.env) / 1048576} MB)` });
    const now = nowIso();
    const title = file.name.replace(/\.[^/.]+$/, "").replace(/_/g, " ");
    const pdf = {
      _id: newId(), title, description: String(form.get("description") || ""), category: String(form.get("category") || ""),
      subject: String(form.get("subject") || ""), semester: String(form.get("semester") || ""), department: String(form.get("department") || ""),
      access: String(form.get("access") || "public"), price: 0, fileId: await putUpload(c.env, file), thumbnailId: null,
      filename: file.name, originalName: file.name, fileSize: file.size, fileType: FILE_TYPES[file.type] || "pdf",
      thumbnail: "", downloads: 0, views: 0, uploadedBy: "admin001", uploadedAt: now, updatedAt: now,
    };
    await insertPdf(c.env.DB, pdf);
    return c.json({ success: true, title, id: pdf._id });
  } catch (err) {
    return c.json({ success: false, message: err.message });
  }
});

// ───────── Categories ─────────
admin.get(`${A}/categories`, async (c) => c.json({ success: true, categories: (await c.env.DB.prepare("SELECT * FROM categories ORDER BY name ASC").all()).results }));
admin.post(`${A}/categories`, async (c) => {
  const { name, department } = await c.req.json().catch(() => ({}));
  if (!name?.trim()) return c.json({ success: false, message: "Name required" });
  const cat = { _id: newId(), name: name.trim(), department: (department || name).trim(), pdfCount: 0, createdAt: nowIso() };
  try {
    await c.env.DB.prepare("INSERT INTO categories (_id, name, department, pdfCount, createdAt) VALUES (?,?,?,?,?)").bind(cat._id, cat.name, cat.department, 0, cat.createdAt).run();
  } catch {
    return c.json({ success: false, message: "A category with that name already exists" });
  }
  return c.json({ success: true, category: cat });
});
admin.delete(`${A}/categories/:id`, async (c) => {
  await c.env.DB.prepare("DELETE FROM categories WHERE _id = ?").bind(c.req.param("id")).run();
  return c.json({ success: true, message: "Category deleted" });
});

// ───────── Users ─────────
const USER_PUBLIC = "_id, username, email, role, status, aiPoints, aiPointsResetAt, aiUsageCount, purchasedPdfs, emailVerified, createdAt, lastLogin";
admin.get(`${A}/users`, async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT ${USER_PUBLIC} FROM users ORDER BY createdAt DESC`).all();
  const users = results.map((u) => ({ ...u, emailVerified: !!u.emailVerified, purchasedPdfs: safeParse(u.purchasedPdfs) || [] }));
  return c.json({ success: true, users, total: users.length });
});
const setUser = (col, val, msg) => async (c) => {
  await c.env.DB.prepare(`UPDATE users SET ${col} = ? WHERE _id = ?`).bind(val, c.req.param("id")).run();
  return c.json({ success: true, message: msg });
};
admin.put(`${A}/users/:id/suspend`, setUser("status", "suspended", "User suspended"));
admin.put(`${A}/users/:id/activate`, setUser("status", "active", "User activated"));
admin.put(`${A}/users/:id/promote`, setUser("role", "moderator", "Promoted"));
admin.put(`${A}/users/:id/resetpoints`, async (c) => {
  await c.env.DB.prepare("UPDATE users SET aiPoints = 5, aiPointsResetAt = ? WHERE _id = ?").bind(new Date(Date.now() + 86400000).toISOString(), c.req.param("id")).run();
  return c.json({ success: true, message: "AI points reset to 5" });
});
admin.delete(`${A}/users/:id`, async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM users WHERE _id = ?").bind(c.req.param("id")).run();
  return r.meta.changes ? c.json({ success: true, message: "User deleted" }) : c.json({ success: false, message: "Not found" });
});

// ───────── Notifications ─────────
admin.post(`${A}/notifications`, async (c) => {
  const { title, message, type = "announcement", sendEmail } = await c.req.json().catch(() => ({}));
  if (!title || !message) return c.json({ success: false, message: "Required" });
  const db = c.env.DB;
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
  const notif = { _id: newId(), title, message, type, sentBy: "admin001", recipients: n, sentAt: nowIso() };
  await db.prepare("INSERT INTO notifications (_id, title, message, type, sentBy, recipients, sentAt) VALUES (?,?,?,?,?,?,?)").bind(notif._id, title, message, type, notif.sentBy, n, notif.sentAt).run();
  if (sendEmail) {
    const { results } = await db.prepare("SELECT email FROM users WHERE status = 'active' AND emailVerified = 1").all();
    c.executionCtx.waitUntil(sendBroadcast(c.env, results.map((r) => r.email), `[MASTER BIOMEDS] ${title}`, announcementMail(title, message)));
  }
  return c.json({ success: true, notification: notif });
});
admin.get(`${A}/notifications`, async (c) =>
  c.json({ success: true, notifications: (await c.env.DB.prepare("SELECT * FROM notifications ORDER BY sentAt DESC LIMIT 50").all()).results }));

// ───────── Analytics ─────────
admin.get(`${A}/analytics`, async (c) => {
  const db = c.env.DB;
  const [top, byCat, totals, ai] = await Promise.all([
    db.prepare("SELECT * FROM pdfs ORDER BY downloads DESC LIMIT 10").all(),
    db.prepare("SELECT c.*, COALESCE(SUM(p.downloads),0) AS downloads FROM categories c LEFT JOIN pdfs p ON p.category = c._id GROUP BY c._id ORDER BY c.name").all(),
    db.prepare("SELECT COALESCE(SUM(fileSize),0) AS storage, COALESCE(SUM(downloads),0) AS dl, (SELECT COUNT(*) FROM users WHERE status='active') AS active FROM pdfs").first(),
    db.prepare("SELECT COUNT(*) AS n FROM ai_chats").first(),
  ]);
  return c.json({ success: true, analytics: { topDownloaded: top.results, byCategory: byCat.results, storageUsed: totals.storage, storageUsedMB: (totals.storage / 1048576).toFixed(2), activeUsers: totals.active, totalDownloads: totals.dl, totalAiQuestions: ai.n } });
});

// ───────── Settings ─────────
admin.get(`${A}/settings`, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE key NOT IN ('admin_password')").all();
  const obj = {};
  results.forEach((s) => { obj[s.key] = s.key === "gemini_api_key" && s.value.length > 6 ? "••••••••••••" + s.value.slice(-6) : s.value; });
  if (!("ads_enabled" in obj)) obj.ads_enabled = "true";
  return c.json({ success: true, settings: obj });
});
admin.post(`${A}/settings/gemini-key`, async (c) => {
  const { apiKey } = await c.req.json().catch(() => ({}));
  if (!apiKey || apiKey.trim().length < 10) return c.json({ success: false, message: "Enter a valid key" });
  await putSetting(c.env.DB, "gemini_api_key", apiKey.trim()).run();
  return c.json({ success: true, message: "Gemini API key saved!" });
});
admin.post(`${A}/settings/change-password`, async (c) => {
  const { currentPassword, newPassword } = await c.req.json().catch(() => ({}));
  if (!currentPassword || !newPassword) return c.json({ success: false, message: "Both fields required" });
  if (newPassword.length < 8) return c.json({ success: false, message: "Min 8 characters" });
  const stored = await getSetting(c.env.DB, "admin_password");
  const ok = stored ? (await verifyPassword(currentPassword, stored)).ok : safeEqual(currentPassword, c.env.ADMIN_PASSWORD || "\u0000");
  if (!ok) return c.json({ success: false, message: "Wrong current password" });
  await putSetting(c.env.DB, "admin_password", await hashPassword(newPassword)).run();
  return c.json({ success: true, message: "Password changed!" });
});
admin.post(`${A}/settings/ai-points`, async (c) => {
  const { points } = await c.req.json().catch(() => ({}));
  if (!points || points < 1 || points > 100) return c.json({ success: false, message: "Points must be 1-100" });
  await putSetting(c.env.DB, "daily_ai_points", Math.floor(points)).run();
  return c.json({ success: true, message: `Daily AI points set to ${Math.floor(points)}` });
});
admin.post(`${A}/settings/ads-toggle`, async (c) => {
  const { enabled } = await c.req.json().catch(() => ({}));
  await putSetting(c.env.DB, "ads_enabled", enabled ? "true" : "false").run();
  return c.json({ success: true, message: enabled ? "Ads turned ON" : "Ads turned OFF" });
});

// ───────── Login/register background videos ─────────
const BG_MAX = 5;
const readBgVideos = async (db) => { try { return JSON.parse((await getSetting(db, "bg_videos")) || "[]"); } catch { return []; } };
admin.get(`${A}/bg-videos`, async (c) => c.json({ success: true, videos: await readBgVideos(c.env.DB), max: BG_MAX, maxMB: maxUploadBytes(c.env) / 1048576 }));
admin.post(`${A}/bg-videos`, async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("video");
    if (!(file instanceof File) || !file.size) return c.json({ success: false, message: "No file selected" });
    const name = file.name || "media";
    const byExt = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", gif: "image/gif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    const type = byExt[(name.split(".").pop() || "").toLowerCase()] || file.type;
    if (!Object.values(byExt).includes(type)) return c.json({ success: false, message: "Allowed: MP4, WebM, GIF, JPG, PNG, WebP" });
    if (file.size > maxUploadBytes(c.env)) return c.json({ success: false, message: `File too large (max ${maxUploadBytes(c.env) / 1048576} MB). Compress it first.` });
    const db = c.env.DB;
    const list = await readBgVideos(db);
    if (list.length >= BG_MAX) return c.json({ success: false, message: `Maximum ${BG_MAX} videos. Delete one first.` });
    const id = await putUpload(c.env, new File([file], name, { type }), "bgv_");
    list.push({ id, name, kind: type.startsWith("image/") ? "image" : "video", size: (file.size / 1048576).toFixed(1) + " MB", addedAt: nowIso() });
    await putSetting(db, "bg_videos", JSON.stringify(list)).run();
    await logActivity(db, "bg_video", `Background media added: ${name}`, "admin001");
    return c.json({ success: true, message: "Uploaded", videos: list });
  } catch (e) {
    return c.json({ success: false, message: e.message });
  }
});
admin.delete(`${A}/bg-videos/:id`, async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const list = await readBgVideos(db);
  if (!list.some((v) => v.id === id)) return c.json({ success: false, message: "Not found" }, 404);
  const rest = list.filter((v) => v.id !== id);
  await putSetting(db, "bg_videos", JSON.stringify(rest)).run();
  await deleteKey(c.env, id);
  return c.json({ success: true, message: "Deleted", videos: rest });
});

// ───────── APK ─────────
admin.post(`${A}/apk/upload`, async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("apk");
    if (!(file instanceof File) || !file.size) return c.json({ success: false, message: "No APK file uploaded" });
    if (file.size > maxUploadBytes(c.env)) return c.json({ success: false, message: `APK too large for browser upload (max ${maxUploadBytes(c.env) / 1048576} MB).` });
    const version = String(form.get("version") || "").trim();
    if (!version) return c.json({ success: false, message: "Version required" });

    const db = c.env.DB;
    const old = await getSetting(db, "apk_file_id");
    const fileId = await putUpload(c.env, new File([file], file.name, { type: "application/vnd.android.package-archive" }), "apk_");
    const sizeMB = (file.size / 1048576).toFixed(1) + " MB";
    await db.batch(Object.entries({
      apk_file_id: fileId, apk_version: version, apk_size: sizeMB,
      apk_name: String(form.get("appname") || "MASTER BIOMEDS"), apk_changelog: String(form.get("changelog") || ""),
    }).map(([k, v]) => putSetting(db, k, v)));
    if (old) await deleteKey(c.env, old);
    await logActivity(db, "apk_update", `APK uploaded: v${version} (${sizeMB})`, "admin001");
    return c.json({ success: true, message: `APK v${version} uploaded! (${sizeMB})` });
  } catch (e) {
    return c.json({ success: false, message: e.message });
  }
});
admin.get(`${A}/apk`, async (c) => c.json({ success: true, apk: await readApkInfo(c.env.DB) }));

admin.get(`${A}/payments`, async (c) => {
  const db = c.env.DB;
  const [list, total] = await Promise.all([
    db.prepare("SELECT * FROM payments ORDER BY createdAt DESC LIMIT 100").all(),
    db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE status = 'completed'").first(),
  ]);
  return c.json({ success: true, payments: list.results, totalRevenue: total.t });
});

export default admin;
