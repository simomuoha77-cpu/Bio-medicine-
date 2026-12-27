import { Hono } from "hono";
import { optionalUser, logActivity } from "../lib/auth.js";
import { serveR2, contentDisposition } from "../lib/r2.js";

const lib = new Hono();

const likeEscape = (s) => String(s).replace(/[\\%_]/g, (m) => "\\" + m);

// ── Login/register background videos (public) ──
const bgList = async (db) => {
  try { return JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'bg_videos'").first())?.value || "[]"); } catch { return []; }
};
lib.get("/api/bg-video/info", async (c) => {
  const list = await bgList(c.env.DB);
  c.header("cache-control", "public, max-age=60");
  return c.json({ success: true, videos: list.map((v) => ({ url: `/api/bg-video/${v.id}`, type: v.kind === "image" ? "image" : "video" })) });
});
lib.get("/api/bg-video/:id", async (c) => {
  const id = c.req.param("id");
  if (!(await bgList(c.env.DB)).some((v) => v.id === id)) return c.text("Not found", 404);
  const cache = "public, max-age=31536000, immutable";
  if (c.env.FILES) return (await serveR2(c, id, { cache, contentType: "video/mp4" })) || c.text("Not found", 404);
  // KV has no Range support: read once and slice, so mobile browsers can seek/stream.
  const { value, metadata } = await c.env.FILES_KV.getWithMetadata(id, { type: "arrayBuffer" });
  if (!value) return c.text("Not found", 404);
  const size = value.byteLength;
  const h = { "content-type": metadata?.contentType || "video/mp4", "accept-ranges": "bytes", "cache-control": cache };
  const m = /bytes=(\d*)-(\d*)/.exec(c.req.header("range") || "");
  if (m && (m[1] || m[2])) {
    const start = m[1] === "" ? Math.max(0, size - parseInt(m[2], 10)) : parseInt(m[1], 10);
    const end = m[1] === "" || m[2] === "" ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    return new Response(value.slice(start, end + 1), { status: 206, headers: { ...h, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
  }
  return new Response(value, { status: 200, headers: { ...h, "content-length": String(size) } });
});

// ── Files / thumbnails (R2) ──
lib.get("/api/files/:fileId", async (c) => {
  const res = await serveR2(c, c.req.param("fileId"));
  return res || c.json({ success: false, message: "File not found" }, 404);
});

lib.get("/api/thumbnail/:fileId", async (c) => {
  // Object keys are random and never reused, so thumbnails can be cached hard.
  const res = await serveR2(c, c.req.param("fileId"), { cache: "public, max-age=604800, immutable", contentType: "image/jpeg" });
  return res || c.text("Not found", 404);
});

// ── Catalogue ──
lib.get("/api/pdfs", async (c) => {
  const { category, search } = c.req.query();
  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(c.req.query("limit") || "20", 10) || 20));
  const where = [];
  const args = [];
  if (category) {
    where.push("category = ?");
    args.push(category);
  }
  if (search) {
    where.push("title LIKE ? ESCAPE '\\'");
    args.push(`%${likeEscape(search)}%`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const db = c.env.DB;
  const [{ results }, totalRow] = await Promise.all([
    db.prepare(`SELECT * FROM pdfs ${w} ORDER BY uploadedAt DESC LIMIT ? OFFSET ?`).bind(...args, limit, (page - 1) * limit).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM pdfs ${w}`).bind(...args).first(),
  ]);
  return c.json({ success: true, pdfs: results, total: totalRow.n });
});

lib.get("/api/categories", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM categories ORDER BY name ASC").all();
  return c.json({ success: true, categories: results });
});

// ── Preview (inline, counts as a view, not a download) ──
lib.get("/api/pdfs/:id/preview", async (c) => {
  const pdf = await c.env.DB.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(c.req.param("id")).first();
  if (!pdf) return c.text("File not found", 404);
  // Count one view per full request, not per Range chunk.
  if (!c.req.header("range")) c.executionCtx.waitUntil(c.env.DB.prepare("UPDATE pdfs SET views = views + 1 WHERE _id = ?").bind(pdf._id).run());
  const res = await serveR2(c, pdf.fileId, {
    disposition: contentDisposition("inline", `${pdf.title}.${pdf.fileType || "pdf"}`),
    contentType: "application/pdf",
  });
  return res || c.text("File not found on server. Please re-upload.", 404);
});

// ── Download ──
// Paid items require a signed-in buyer. The dashboard passes ?t=<token> because window.open() can't set headers.
lib.get("/api/pdfs/:id/download", optionalUser, async (c) => {
  const db = c.env.DB;
  const pdf = await db.prepare("SELECT * FROM pdfs WHERE _id = ?").bind(c.req.param("id")).first();
  if (!pdf) return c.json({ success: false, message: "File not found" }, 404);

  if (pdf.price > 0) {
    const user = c.get("user");
    if (!user) return c.json({ success: false, message: "Please sign in to download this item." }, 401);
    const paid = await db
      .prepare("SELECT 1 AS ok FROM payments WHERE userId = ? AND pdfId = ? AND status = 'completed' LIMIT 1")
      .bind(user._id, pdf._id)
      .first();
    if (!paid) {
      // A person in a browser gets the payment window; apps still get the JSON error.
      if ((c.req.header("accept") || "").includes("text/html")) return c.redirect(`/dashboard.html?buy=${encodeURIComponent(pdf._id)}`);
      return c.json({ success: false, message: "Purchase required to download this item." }, 402);
    }
  }

  const res = await serveR2(c, pdf.fileId, {
    disposition: contentDisposition("attachment", `${pdf.title}.${pdf.fileType || "pdf"}`),
    contentType: "application/octet-stream",
  });
  if (!res) return c.json({ success: false, message: "File not found on server. Please re-upload." }, 404);

  if (!c.req.header("range")) {
    c.executionCtx.waitUntil(
      Promise.all([
        db.prepare("UPDATE pdfs SET downloads = downloads + 1 WHERE _id = ?").bind(pdf._id).run(),
        logActivity(db, "download", `Downloaded: ${pdf.title}`),
      ])
    );
  }
  return res;
});

// ── Public info ──
lib.get("/api/notifications", async (c) => {
  try {
    const { results } = await c.env.DB.prepare("SELECT * FROM notifications ORDER BY sentAt DESC LIMIT 20").all();
    return c.json({ success: true, notifications: results });
  } catch {
    return c.json({ success: false, notifications: [] });
  }
});

lib.get("/api/ads-status", async (c) => {
  try {
    const s = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'ads_enabled'").first();
    return c.json({ success: true, enabled: s ? s.value === "true" : true });
  } catch {
    return c.json({ success: true, enabled: true });
  }
});

const APK_KEYS = ["apk_version", "apk_size", "apk_changelog", "apk_name", "apk_file_id"];
export async function readApkInfo(db) {
  const { results } = await db.prepare(`SELECT key, value FROM settings WHERE key IN (${APK_KEYS.map(() => "?").join(",")})`).bind(...APK_KEYS).all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

lib.get("/api/apk/info", async (c) => {
  try {
    return c.json({ success: true, apk: await readApkInfo(c.env.DB) });
  } catch {
    return c.json({ success: false, apk: {} });
  }
});

lib.get("/api/apk/download", async (c) => {
  const info = await readApkInfo(c.env.DB);
  if (!info.apk_file_id) return c.json({ success: false, message: "No APK available" }, 404);
  const name = `${info.apk_name || "MASTER-BIOMEDS"}-v${info.apk_version || "1.0"}.apk`;
  const res = await serveR2(c, info.apk_file_id, {
    disposition: contentDisposition("attachment", name),
    contentType: "application/vnd.android.package-archive",
  });
  return res || c.json({ success: false, message: "APK file not found" }, 404);
});

export default lib;
