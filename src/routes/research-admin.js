import { Hono } from "hono";
import { adminAuth } from "../lib/auth.js";
import { newId, nowIso } from "../lib/util.js";

// ───────── Admin pages for the Master Research Hub ─────────
// Mirrors the Base44 app's "Admin/students", "Admin/projects", "Admin/programmes",
// "Admin/campuses", "Admin/suggestions" and "Admin/manage/:entityKey" pages.
const ra = new Hono();
const RA = "/api/mbx9k/research";
ra.use(`${RA}/*`, adminAuth);

const clip = (v, n) => String(v ?? "").slice(0, n);
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

// ── Overview (counts for the Research Hub dashboard card) ──
ra.get(`${RA}/overview`, async (c) => {
  const db = c.env.DB;
  const [projects, students, programmes, campuses, suggestions] = await Promise.all([
    db.prepare("SELECT COUNT(*) n FROM research_projects").first(),
    db.prepare("SELECT COUNT(DISTINCT userId) n FROM research_projects").first(),
    db.prepare("SELECT COUNT(*) n FROM research_programmes").first(),
    db.prepare("SELECT COUNT(*) n FROM research_campuses").first(),
    db.prepare("SELECT COUNT(*) n FROM research_suggestions WHERE status = 'new'").first(),
  ]);
  return c.json({
    success: true,
    stats: { projects: projects.n, students: students.n, programmes: programmes.n, campuses: campuses.n, newSuggestions: suggestions.n },
  });
});

// ── Students (users who have at least one research project) ──
ra.get(`${RA}/students`, async (c) => {
  const db = c.env.DB;
  const q = clip(c.req.query("q") || "", 120).trim();
  const where = q ? "WHERE u.username LIKE ? OR u.email LIKE ?" : "";
  const args = q ? [`%${q}%`, `%${q}%`] : [];
  const { results } = await db
    .prepare(
      `SELECT u._id AS id, u.username, u.email, u.createdAt,
              COUNT(rp._id) AS projectCount, MAX(rp.updatedAt) AS lastActive
       FROM users u JOIN research_projects rp ON rp.userId = u._id
       ${where}
       GROUP BY u._id ORDER BY lastActive DESC LIMIT 200`
    )
    .bind(...args)
    .all();
  return c.json({ success: true, students: results });
});

// ── Projects (every research project, with the owning student) ──
ra.get(`${RA}/projects`, async (c) => {
  const db = c.env.DB;
  const q = clip(c.req.query("q") || "", 120).trim();
  const where = q ? "WHERE rp.title LIKE ? OR u.username LIKE ? OR u.email LIKE ? OR rp.profile LIKE ?" : "";
  const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : [];
  const { results } = await db
    .prepare(
      `SELECT rp._id AS id, rp.title, rp.path, rp.profile, rp.topic, rp.deadline, rp.createdAt, rp.updatedAt,
              u.username, u.email
       FROM research_projects rp JOIN users u ON u._id = rp.userId
       ${where}
       ORDER BY rp.updatedAt DESC LIMIT 300`
    )
    .bind(...args)
    .all();
  return c.json({
    success: true,
    projects: results.map((r) => {
      const profile = parseJson(r.profile, {});
      const topic = parseJson(r.topic, {});
      return { id: r.id, title: r.title || topic.title || "(untitled)", path: r.path, programme: profile.programme || "", institution: profile.institution || "", level: profile.level || "", deadline: r.deadline, createdAt: r.createdAt, updatedAt: r.updatedAt, username: r.username, email: r.email };
    }),
  });
});
ra.delete(`${RA}/projects/:id`, async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const row = await db.prepare("SELECT _id FROM research_projects WHERE _id = ?").bind(id).first();
  if (!row) return c.json({ success: false, message: "Project not found" }, 404);
  await db.batch([
    db.prepare("DELETE FROM research_sections WHERE projectId = ?").bind(id),
    db.prepare("DELETE FROM research_reminders WHERE projectId = ?").bind(id),
    db.prepare("DELETE FROM research_projects WHERE _id = ?").bind(id),
  ]);
  return c.json({ success: true, message: "Project deleted" });
});

// ── Programmes & Campuses: plain reference lists, same shape ──
const ENTITIES = {
  programmes: { table: "research_programmes", cols: ["name"] },
  campuses: { table: "research_campuses", cols: ["name", "location"] },
};
async function listEntity(c, key) {
  const e = ENTITIES[key];
  const { results } = await c.env.DB.prepare(`SELECT * FROM ${e.table} ORDER BY name ASC`).all();
  return c.json({ success: true, items: results });
}
async function createEntity(c, key) {
  const e = ENTITIES[key];
  const body = await c.req.json().catch(() => ({}));
  const name = clip(body.name, 150).trim();
  if (!name) return c.json({ success: false, message: "Name is required" });
  const id = newId();
  try {
    const cols = e.cols.map((k) => (k === "name" ? name : clip(body[k], 200).trim()));
    await c.env.DB.prepare(`INSERT INTO ${e.table} (_id, ${e.cols.join(", ")}, createdAt) VALUES (?, ${e.cols.map(() => "?").join(", ")}, ?)`).bind(id, ...cols, nowIso()).run();
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) return c.json({ success: false, message: "That name already exists" });
    throw err;
  }
  return c.json({ success: true, message: "Added", id });
}
async function updateEntity(c, key, id) {
  const e = ENTITIES[key];
  const body = await c.req.json().catch(() => ({}));
  const row = await c.env.DB.prepare(`SELECT _id FROM ${e.table} WHERE _id = ?`).bind(id).first();
  if (!row) return c.json({ success: false, message: "Not found" }, 404);
  const sets = [], args = [];
  for (const k of e.cols) {
    if (body[k] !== undefined) { sets.push(`${k} = ?`); args.push(clip(body[k], k === "name" ? 150 : 200).trim()); }
  }
  if (!sets.length) return c.json({ success: false, message: "Nothing to update" });
  try {
    await c.env.DB.prepare(`UPDATE ${e.table} SET ${sets.join(", ")} WHERE _id = ?`).bind(...args, id).run();
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) return c.json({ success: false, message: "That name already exists" });
    throw err;
  }
  return c.json({ success: true, message: "Updated" });
}
async function deleteEntity(c, key, id) {
  const e = ENTITIES[key];
  await c.env.DB.prepare(`DELETE FROM ${e.table} WHERE _id = ?`).bind(id).run();
  return c.json({ success: true, message: "Deleted" });
}
for (const key of Object.keys(ENTITIES)) {
  ra.get(`${RA}/${key}`, (c) => listEntity(c, key));
  ra.post(`${RA}/${key}`, (c) => createEntity(c, key));
  ra.put(`${RA}/${key}/:id`, (c) => updateEntity(c, key, c.req.param("id")));
  ra.delete(`${RA}/${key}/:id`, (c) => deleteEntity(c, key, c.req.param("id")));
}

// ── Generic entity manager (mirrors Base44's "Admin/manage/:entityKey") ──
ra.get(`${RA}/manage/:entityKey`, (c) => {
  const key = c.req.param("entityKey");
  if (!ENTITIES[key]) return c.json({ success: false, message: "Unknown entity" }, 404);
  return listEntity(c, key);
});
ra.post(`${RA}/manage/:entityKey`, (c) => {
  const key = c.req.param("entityKey");
  if (!ENTITIES[key]) return c.json({ success: false, message: "Unknown entity" }, 404);
  return createEntity(c, key);
});

// ── Suggestions (student feedback submitted from the Research Hub) ──
ra.get(`${RA}/suggestions`, async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT s._id AS id, s.message, s.status, s.createdAt, u.username, u.email
       FROM research_suggestions s JOIN users u ON u._id = s.userId
       ORDER BY s.createdAt DESC LIMIT 300`
    )
    .all();
  return c.json({ success: true, suggestions: results });
});
ra.put(`${RA}/suggestions/:id`, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const status = body.status === "reviewed" ? "reviewed" : "new";
  const r = await c.env.DB.prepare("UPDATE research_suggestions SET status = ? WHERE _id = ?").bind(status, c.req.param("id")).run();
  if (!r.meta.changes) return c.json({ success: false, message: "Not found" }, 404);
  return c.json({ success: true, message: "Updated" });
});
ra.delete(`${RA}/suggestions/:id`, async (c) => {
  await c.env.DB.prepare("DELETE FROM research_suggestions WHERE _id = ?").bind(c.req.param("id")).run();
  return c.json({ success: true, message: "Deleted" });
});

export default ra;
