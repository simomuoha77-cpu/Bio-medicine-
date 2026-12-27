import { Hono } from "hono";
import { userAuth, rateLimit, logActivity } from "../lib/auth.js";
import { newId, nowIso, parseJsonSafe } from "../lib/util.js";
import { SECTIONS, SECTION_BY_ID, TEXT_SECTION_IDS, PROFILE_FIELDS, computeProgress, wordCount, publicOutline } from "../research/outline.js";
import { sanitizeSettings, OPTIONS, DEFAULTS } from "../research/settings.js";
import { ACTIONS, runAction, suggestTopics, reviewTopic, reviewDocument, finalReview } from "../research/ai.js";
import { docxToText, splitIntoSections } from "../research/docs.js";
import { daysUntil } from "../research/reminders.js";
import { recordSuggestion, ensureSchema } from "../research/hub.js";

const rs = new Hono();
rs.use("/api/research/*", async (c, next) => (c.req.path === "/api/research/outline" ? next() : userAuth(c, next)));
rs.use("/api/research/*", async (c, next) => { await ensureSchema(c.env.DB); await next(); });

const clip = (v, n) => String(v ?? "").slice(0, n);
const validDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && s >= "2020-01-01" && s <= "2100-01-01";
const aiFail = (c, e) => c.json({ success: false, message: e?.message === "AI is not configured" ? "The AI assistant isn't switched on yet. Ask the administrator to add the AI key." : "The AI assistant is busy. Please try again in a moment." }, 503);

// ───────────── data access ─────────────
async function getSettings(db, userId) {
  const row = await db.prepare("SELECT data FROM research_settings WHERE userId = ?").bind(userId).first();
  return sanitizeSettings(parseJsonSafe(row?.data, {}));
}
const parseProject = (r) => ({ id: r._id, userId: r.userId, path: r.path, title: r.title, profile: parseJsonSafe(r.profile, {}), topic: parseJsonSafe(r.topic, {}), deadline: r.deadline, createdAt: r.createdAt, updatedAt: r.updatedAt });
async function ownProject(c, id) {
  const r = await c.env.DB.prepare("SELECT * FROM research_projects WHERE _id = ? AND userId = ?").bind(id, c.get("user")._id).first();
  return r ? parseProject(r) : null;
}
async function sectionRows(db, projectId) {
  const { results } = await db.prepare("SELECT sectionId, notes, draft, status, words, updatedAt FROM research_sections WHERE projectId = ?").bind(projectId).all();
  return Object.fromEntries(results.map((r) => [r.sectionId, { notes: r.notes, draft: r.draft, status: r.status, words: r.words, updatedAt: r.updatedAt }]));
}
const view = (p, rows) => ({ id: p.id, path: p.path, title: p.title, profile: p.profile, topic: p.topic, deadline: p.deadline, createdAt: p.createdAt, updatedAt: p.updatedAt, sections: rows, progress: computeProgress(p, rows) });
const touch = (db, id) => db.prepare("UPDATE research_projects SET updatedAt = ? WHERE _id = ?").bind(nowIso(), id).run();
const objectivesOf = (p, rows) => (rows.ch1_objectives?.draft || "").trim() || (p.topic?.objectives || []).map((o, i) => `${i + 1}. ${o}`).join("\n");

// ───────────── public reference lists (for the profile form) ─────────────
rs.get("/api/research/options", async (c) => {
  const db = c.env.DB;
  const list = async (sql) => (await db.prepare(sql).all()).results;
  const [p, cam, dep, sup, areas] = await Promise.all([
    list("SELECT name, campuses FROM research_programmes WHERE status = 'active' ORDER BY name"),
    list("SELECT name FROM research_campuses WHERE status = 'active' ORDER BY name"),
    list("SELECT name FROM research_departments WHERE status = 'active' ORDER BY name"),
    list("SELECT name FROM research_supervisors WHERE status = 'active' ORDER BY name"),
    list("SELECT name FROM research_areas WHERE status = 'active' ORDER BY name"),
  ]);
  const names = (r) => r.map((x) => x.name);
  c.header("Cache-Control", "no-store");
  return c.json({
    success: true, programmes: names(p), campuses: names(cam), departments: names(dep), supervisors: names(sup), areas: names(areas),
    programmeCampuses: Object.fromEntries(p.filter((x) => x.campuses).map((x) => [x.name, x.campuses.split(",").map((s) => s.trim().toLowerCase())])),
  });
});

// ───────────── student suggestions / feedback ─────────────
rs.post("/api/research/suggestions", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const message = clip(body.message, 1000).trim();
  if (message.length < 3) return c.json({ success: false, message: "Please write a bit more detail" });
  await c.env.DB.prepare("INSERT INTO research_suggestions (_id, userId, message, status, createdAt) VALUES (?, ?, ?, 'new', ?)")
    .bind(newId(), c.get("user")._id, message, nowIso()).run();
  return c.json({ success: true, message: "Thanks! Your suggestion was sent to the admin." });
});

// ───────────── public outline ─────────────
rs.get("/api/research/outline", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.json({ success: true, ...publicOutline(), actions: Object.entries(ACTIONS).map(([id, a]) => ({ id, label: a.label, icon: a.icon, produces: a.produces })), options: OPTIONS, defaults: DEFAULTS });
});

// ───────────── home ─────────────
rs.get("/api/research/home", async (c) => {
  const db = c.env.DB, user = c.get("user");
  const settings = await getSettings(db, user._id);
  const { results } = await db.prepare("SELECT * FROM research_projects WHERE userId = ? ORDER BY updatedAt DESC LIMIT 20").bind(user._id).all();
  const projects = results.map(parseProject);
  let rowsByProject = {};
  if (projects.length) {
    const { results: secs } = await db.prepare(`SELECT projectId, sectionId, status FROM research_sections WHERE projectId IN (${projects.map(() => "?").join(",")})`).bind(...projects.map((p) => p.id)).all();
    for (const s of secs) (rowsByProject[s.projectId] ||= {})[s.sectionId] = { status: s.status };
  }
  const summaries = projects.map((p) => ({ id: p.id, path: p.path, title: p.title, deadline: p.deadline, updatedAt: p.updatedAt, progress: computeProgress(p, rowsByProject[p.id] || {}) }));
  const today = nowIso().slice(0, 10);
  const upcoming = summaries.filter((p) => p.deadline && p.deadline >= today).sort((a, b) => a.deadline.localeCompare(b.deadline))[0];
  return c.json({
    success: true, settings, name: user.username, projects: summaries, latest: summaries[0] || null,
    nextDeadline: settings.showDeadline && upcoming ? { projectId: upcoming.id, title: upcoming.title, date: upcoming.deadline, daysLeft: daysUntil(upcoming.deadline, today) } : null,
  });
});

// ───────────── projects ─────────────
rs.post("/api/research/projects", async (c) => {
  const { path } = await c.req.json().catch(() => ({}));
  const p = ["discover", "topic", "document"].includes(path) ? path : "topic";
  const { n } = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM research_projects WHERE userId = ?").bind(c.get("user")._id).first();
  if (n >= 20) return c.json({ success: false, message: "You can keep up to 20 research projects. Delete an old one first." }, 400);
  const id = newId(), now = nowIso();
  await c.env.DB.prepare("INSERT INTO research_projects (_id, userId, path, createdAt, updatedAt) VALUES (?,?,?,?,?)").bind(id, c.get("user")._id, p, now, now).run();
  return c.json({ success: true, project: view({ id, path: p, title: "", profile: {}, topic: {}, deadline: null, createdAt: now, updatedAt: now }, {}) });
});

rs.get("/api/research/projects/:id", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  return c.json({ success: true, project: view(p, await sectionRows(c.env.DB, p.id)) });
});

rs.put("/api/research/projects/:id", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (b.profile && typeof b.profile === "object") {
    const next = { ...p.profile };
    for (const f of PROFILE_FIELDS) if (f.id in b.profile) {
      const v = clip(b.profile[f.id], 200).trim();
      if (f.options && v && !f.options.includes(v)) continue;
      next[f.id] = v;
    }
    p.profile = next;
    for (const [field, kind] of [["programme", "programme"], ["institution", "campus"], ["department", "department"]])
      if (field in b.profile) await recordSuggestion(c.env.DB, c.get("user")._id, kind, next[field]);
  }
  if (b.topic && typeof b.topic === "object") {
    const t = { ...p.topic };
    if ("title" in b.topic) t.title = clip(b.topic.title, 250).trim();
    if ("confirmed" in b.topic) t.confirmed = b.topic.confirmed === true;
    if (Array.isArray(b.topic.objectives)) t.objectives = b.topic.objectives.slice(0, 6).map((o) => clip(o, 300).trim()).filter(Boolean);
    p.topic = t; p.title = t.title || p.title;
  }
  if ("deadline" in b) p.deadline = b.deadline === null || b.deadline === "" ? null : validDate(b.deadline) ? b.deadline : p.deadline;
  if (["discover", "topic", "document"].includes(b.path)) p.path = b.path;
  await c.env.DB.prepare("UPDATE research_projects SET path=?, title=?, profile=?, topic=?, deadline=?, updatedAt=? WHERE _id=?")
    .bind(p.path, p.title, JSON.stringify(p.profile), JSON.stringify(p.topic), p.deadline, nowIso(), p.id).run();
  return c.json({ success: true, project: view(p, await sectionRows(c.env.DB, p.id)) });
});

rs.delete("/api/research/projects/:id", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM research_sections WHERE projectId = ?").bind(p.id),
    c.env.DB.prepare("DELETE FROM research_reminders WHERE projectId = ?").bind(p.id),
    c.env.DB.prepare("DELETE FROM research_projects WHERE _id = ?").bind(p.id),
  ]);
  return c.json({ success: true });
});

// ───────────── sections ─────────────
rs.put("/api/research/projects/:id/sections/:sid", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const sid = c.req.param("sid");
  if (!TEXT_SECTION_IDS.includes(sid)) return c.json({ success: false, message: "That section is edited on its own screen." }, 400);
  const b = await c.req.json().catch(() => ({}));
  const rows = await sectionRows(c.env.DB, p.id);
  const cur = rows[sid] || { notes: "", draft: "", status: "empty" };
  const notes = "notes" in b ? clip(b.notes, 8000) : cur.notes;
  const draft = "draft" in b ? clip(b.draft, 60000) : cur.draft;
  let status = ["empty", "draft", "complete"].includes(b.status) ? b.status : cur.status;
  if (!("status" in b)) status = cur.status === "complete" && draft.trim() ? "complete" : draft.trim() ? "draft" : "empty";
  if (status !== "complete" && !draft.trim() && !notes.trim()) status = "empty";
  const words = wordCount(draft), now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO research_sections (projectId, sectionId, notes, draft, status, words, updatedAt) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(projectId, sectionId) DO UPDATE SET notes=excluded.notes, draft=excluded.draft, status=excluded.status, words=excluded.words, updatedAt=excluded.updatedAt`
  ).bind(p.id, sid, notes, draft, status, words, now).run();
  await touch(c.env.DB, p.id);
  rows[sid] = { notes, draft, status, words, updatedAt: now };
  return c.json({ success: true, section: { id: sid, status, words, updatedAt: now }, progress: computeProgress(p, rows) });
});

// ───────────── AI assistance ─────────────
async function aiGate(c) {
  const rl = await rateLimit(c, `research-ai:${c.get("user")._id}`, 80, 3600);
  return rl.limited ? c.json({ success: false, message: "You've used a lot of AI help this hour. Take a short break and try again soon." }, 429) : null;
}

rs.post("/api/research/projects/:id/ai", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (!ACTIONS[b.action]) return c.json({ success: false, message: "Unknown AI action" }, 400);
  if (!TEXT_SECTION_IDS.includes(b.sectionId)) return c.json({ success: false, message: "Choose a writing section first." }, 400);
  const limited = await aiGate(c); if (limited) return limited;
  const rows = await sectionRows(c.env.DB, p.id);
  try {
    const text = await runAction(c.env, { action: b.action, settings: await getSettings(c.env.DB, c.get("user")._id), project: p, sectionId: b.sectionId, notes: "notes" in b ? b.notes : rows[b.sectionId]?.notes, draft: "draft" in b ? b.draft : rows[b.sectionId]?.draft, objectivesText: objectivesOf(p, rows) });
    return c.json({ success: true, action: b.action, produces: ACTIONS[b.action].produces, text });
  } catch (e) { return aiFail(c, e); }
});

rs.post("/api/research/topics/suggest", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const limited = await aiGate(c); if (limited) return limited;
  try { return c.json({ success: true, topics: await suggestTopics(c.env, { facilities: await facilityList(c.env.DB), profile: b.profile, interests: b.interests, settings: await getSettings(c.env.DB, c.get("user")._id) }) }); }
  catch (e) { return aiFail(c, e); }
});

rs.post("/api/research/topics/review", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const topic = clip(b.topic, 400).trim();
  if (topic.length < 8) return c.json({ success: false, message: "Write your topic first (at least a few words)." }, 400);
  const limited = await aiGate(c); if (limited) return limited;
  try { return c.json({ success: true, review: await reviewTopic(c.env, { facilities: await facilityList(c.env.DB), topic, profile: b.profile, settings: await getSettings(c.env.DB, c.get("user")._id) }) }); }
  catch (e) { return aiFail(c, e); }
});

async function facilityList(db) {
  const { results } = await db.prepare("SELECT name, level, county, equipment FROM research_facilities WHERE status = 'active' LIMIT 60").all();
  return results.map((f) => `- ${f.name} (${[f.level, f.county].filter(Boolean).join(", ")})${f.equipment ? ": " + f.equipment : ""}`).join("\n").slice(0, 4000);
}

// ───────────── uploaded document ─────────────
const MAX_UPLOAD = 8 * 1024 * 1024;
function toBase64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }

rs.post("/api/research/projects/:id/review-upload", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return c.json({ success: false, message: "Choose a file to upload." }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ success: false, message: "That file is too large (max 8 MB)." }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = (file.name || "").toLowerCase();
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let text = "", pdf = null;
  try {
    if (name.endsWith(".docx") && isZip) text = await docxToText(bytes.buffer);
    else if (name.endsWith(".pdf") && isPdf) pdf = toBase64(bytes);
    else if (name.endsWith(".txt") || name.endsWith(".md")) text = new TextDecoder().decode(bytes);
    else return c.json({ success: false, message: "Please upload a .docx, .pdf or .txt file." }, 400);
  } catch (e) { return c.json({ success: false, message: e.message || "Could not read that file." }, 400); }
  if (!pdf && text.trim().length < 80) return c.json({ success: false, message: "That file has too little text to review." }, 400);

  const { sections, detected } = pdf ? { sections: {}, detected: [] } : splitIntoSections(text);
  const firstLine = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 8 && l.length < 250) || "";
  const base = { success: true, detected, titleGuess: firstLine, importable: sections, canImport: !pdf };
  const limited = await aiGate(c); if (limited) return limited;
  // The structure check works without AI, so the student can still import their sections if the AI is unavailable.
  try {
    const review = await reviewDocument(c.env, { text, pdf, detected: detected.map((d) => SECTION_BY_ID[d]?.title).filter(Boolean).join(", "), profile: p.profile, settings: await getSettings(c.env.DB, c.get("user")._id) });
    return c.json({ ...base, review });
  } catch (e) {
    if (pdf) return aiFail(c, e);   // a PDF can only be reviewed by the AI
    return c.json({ ...base, review: null, reviewError: e?.message === "AI is not configured" ? "AI review isn't switched on yet, but you can still import your sections below." : "The AI review is busy right now, but you can still import your sections below." });
  }
});

rs.post("/api/research/projects/:id/import", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const b = await c.req.json().catch(() => ({}));
  const incoming = b.sections && typeof b.sections === "object" ? b.sections : {};
  const rows = await sectionRows(c.env.DB, p.id);
  const stmts = [], now = nowIso(); let imported = 0, skipped = 0;
  for (const [sid, textRaw] of Object.entries(incoming)) {
    if (!TEXT_SECTION_IDS.includes(sid)) continue;
    const text = clip(textRaw, 60000).trim();
    if (!text) continue;
    if (rows[sid]?.draft?.trim() && b.overwrite !== true) { skipped++; continue; }
    const words = wordCount(text);
    stmts.push(c.env.DB.prepare(`INSERT INTO research_sections (projectId, sectionId, notes, draft, status, words, updatedAt) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(projectId, sectionId) DO UPDATE SET draft=excluded.draft, status='draft', words=excluded.words, updatedAt=excluded.updatedAt`).bind(p.id, sid, rows[sid]?.notes || "", text, "draft", words, now));
    rows[sid] = { ...(rows[sid] || { notes: "" }), draft: text, status: "draft", words };
    imported++;
  }
  if (typeof b.title === "string" && b.title.trim() && !p.title) { p.title = clip(b.title, 250).trim(); p.topic = { ...p.topic, title: p.title }; stmts.push(c.env.DB.prepare("UPDATE research_projects SET title=?, topic=? WHERE _id=?").bind(p.title, JSON.stringify(p.topic), p.id)); }
  for (let i = 0; i < stmts.length; i += 40) await c.env.DB.batch(stmts.slice(i, i + 40));
  await touch(c.env.DB, p.id);
  await logActivity(c.env.DB, "research_import", `Imported ${imported} sections`, c.get("user")._id);
  return c.json({ success: true, imported, skipped, project: view(p, rows) });
});

// ───────────── final review ─────────────
export function assembleText(p, rows) {
  const out = [p.title ? `TITLE: ${p.title}` : ""];
  for (const s of SECTIONS) if (s.kind === "text" && rows[s.id]?.draft?.trim()) out.push(`\n## ${s.num ? s.num + " " : ""}${s.title}\n${rows[s.id].draft.trim()}`);
  return out.join("\n");
}
rs.post("/api/research/projects/:id/final-review", async (c) => {
  const p = await ownProject(c, c.req.param("id"));
  if (!p) return c.json({ success: false, message: "Project not found" }, 404);
  const rows = await sectionRows(c.env.DB, p.id);
  const assembled = assembleText(p, rows);
  if (assembled.length < 200) return c.json({ success: false, message: "Write some sections first, then run the final review." }, 400);
  const limited = await aiGate(c); if (limited) return limited;
  try { return c.json({ success: true, review: await finalReview(c.env, { assembled, project: p, settings: await getSettings(c.env.DB, c.get("user")._id) }) }); }
  catch (e) { return aiFail(c, e); }
});

// ───────────── settings ─────────────
rs.get("/api/research/settings", async (c) => c.json({ success: true, settings: await getSettings(c.env.DB, c.get("user")._id) }));
rs.put("/api/research/settings", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const settings = sanitizeSettings(b, await getSettings(c.env.DB, c.get("user")._id));
  await c.env.DB.prepare("INSERT INTO research_settings (userId, data, updatedAt) VALUES (?,?,?) ON CONFLICT(userId) DO UPDATE SET data=excluded.data, updatedAt=excluded.updatedAt")
    .bind(c.get("user")._id, JSON.stringify(settings), nowIso()).run();
  return c.json({ success: true, settings });
});

export default rs;
