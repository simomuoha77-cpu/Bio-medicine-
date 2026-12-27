import { Hono } from "hono";
import { adminAuth } from "../lib/auth.js";
import { newId, nowIso } from "../lib/util.js";
import { computeProgress } from "../research/outline.js";
import { getHubConfig, addOfficial, ensureSchema, TABLES } from "../research/hub.js";

// ───────── Admin pages for the Master Research Hub ─────────
// Mirrors the Base44 app's "Admin/students", "Admin/projects", "Admin/programmes",
// "Admin/campuses", "Admin/suggestions" and "Admin/manage/:entityKey" pages.
const ra = new Hono();
const RA = "/api/mbx9k/research";
ra.use(`${RA}/*`, adminAuth);
ra.use(`${RA}/*`, async (c, next) => { await ensureSchema(c.env.DB); await next(); });

const clip = (v, n) => String(v ?? "").slice(0, n);
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

// ── Every project with its owner, stage and progress ──
async function allProjects(db) {
  const [{ results: rows }, { results: secs }, { results: progs }] = await Promise.all([
    db.prepare(`SELECT rp.*, u.username, u.email FROM research_projects rp JOIN users u ON u._id = rp.userId ORDER BY rp.updatedAt DESC`).all(),
    db.prepare("SELECT projectId, sectionId, status, draft <> '' AS hasDraft FROM research_sections").all(),
    db.prepare("SELECT name, department FROM research_programmes").all(),
  ]);
  const byProject = {};
  for (const s of secs) (byProject[s.projectId] ||= {})[s.sectionId] = { status: s.status, hasDraft: !!s.hasDraft };
  const deptOf = Object.fromEntries(progs.map((p) => [p.name.toLowerCase(), p.department]));
  return rows.map((r) => {
    const profile = parseJson(r.profile, {}), topic = parseJson(r.topic, {});
    const sections = byProject[r._id] || {};
    const progress = computeProgress({ profile, topic }, sections);
    const writing = progress.milestones.filter((m) => m.id.startsWith("ch") || m.id === "refs");
    const stage = progress.nextSectionId === null ? "complete"
      : writing.every((m) => m.done) ? "review"
      : Object.values(sections).some((s) => s.hasDraft) ? "drafting"
      : topic.confirmed ? "topic" : "profile";
    return {
      id: r._id, title: r.title || topic.title || "", path: r.path, stage, percent: progress.sectionPercent,
      student: profile.fullName || r.username, regNo: profile.regNo || "",
      programme: profile.programme || "", campus: profile.institution || "",
      department: profile.department || deptOf[(profile.programme || "").toLowerCase()] || "",
      level: profile.level || "", deadline: r.deadline, createdAt: r.createdAt, updatedAt: r.updatedAt,
      username: r.username, email: r.email,
    };
  });
}

// ── Dashboard ──
ra.get(`${RA}/overview`, async (c) => {
  const db = c.env.DB;
  const count = async (sql) => (await db.prepare(sql).first()).n;
  const active = (t) => count(`SELECT COUNT(*) n FROM ${t} WHERE status = 'active'`);
  const [projects, students, programmes, campuses, departments, areas, facilities, supervisors, sectionsWritten, topics, newSuggestions, pendingCommunity] = await Promise.all([
    count("SELECT COUNT(*) n FROM research_projects"),
    count("SELECT COUNT(DISTINCT userId) n FROM research_projects"),
    active("research_programmes"), active("research_campuses"), active("research_departments"),
    active("research_areas"), active("research_facilities"), active("research_supervisors"),
    count("SELECT COUNT(*) n FROM research_sections WHERE draft <> ''"),
    count("SELECT COUNT(*) n FROM research_projects WHERE title <> ''"),
    count("SELECT COUNT(*) n FROM research_suggestions WHERE status = 'new'"),
    count("SELECT COUNT(*) n FROM research_community WHERE status = 'pending'"),
  ]);
  const { results: monthly } = await db.prepare("SELECT substr(createdAt, 1, 7) AS month, COUNT(*) AS n FROM research_projects GROUP BY month ORDER BY month DESC LIMIT 6").all();
  return c.json({
    success: true,
    stats: { projects, students, programmes, campuses, departments, areas, facilities, supervisors, sectionsWritten, topics, newSuggestions, pendingCommunity },
    monthly: monthly.reverse(),
  });
});

// ── Cohort oversight (the screen groups and filters these rows) ──
ra.get(`${RA}/cohort`, async (c) => c.json({ success: true, projects: await allProjects(c.env.DB) }));

// ── Students (all registered users) ──
ra.get(`${RA}/students`, async (c) => {
  const q = clip(c.req.query("q") || "", 120).trim();
  const where = q ? "WHERE u.username LIKE ? OR u.email LIKE ?" : "";
  const args = q ? [`%${q}%`, `%${q}%`] : [];
  const { results } = await c.env.DB
    .prepare(
      `SELECT u._id AS id, u.username, u.email, u.role, u.createdAt,
              COUNT(rp._id) AS projectCount, MAX(rp.updatedAt) AS lastActive
       FROM users u LEFT JOIN research_projects rp ON rp.userId = u._id
       ${where}
       GROUP BY u._id ORDER BY u.createdAt DESC LIMIT 500`
    )
    .bind(...args)
    .all();
  return c.json({ success: true, students: results });
});

// ── Projects (read-only list, plus the existing delete) ──
ra.get(`${RA}/projects`, async (c) => {
  const q = clip(c.req.query("q") || "", 120).trim().toLowerCase();
  let projects = await allProjects(c.env.DB);
  if (q) projects = projects.filter((p) => [p.title, p.student, p.username, p.email, p.programme, p.regNo].join(" ").toLowerCase().includes(q));
  return c.json({ success: true, projects: projects.map((p) => ({ ...p, title: p.title || "(untitled)", institution: p.campus })) });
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

// ── Reference lists: same add / edit / on-off / archive behaviour ──
const ENTITIES = {
  programmes: ["name", "code", "level", "department", "campuses"],
  campuses: ["name", "code", "county", "location"],
  departments: ["name", "code"],
  areas: ["name", "description"],
  facilities: ["name", "level", "county", "subCounty", "equipment"],
  supervisors: ["name", "email", "department"],
};
const STATUSES = ["active", "inactive", "archived"];
const unique = (err) => String(err.message).includes("UNIQUE");

for (const [key, cols] of Object.entries(ENTITIES)) {
  const table = TABLES[key];
  const value = (body, k) => clip(body[k], k === "name" ? 150 : 500).trim();
  ra.get(`${RA}/${key}`, async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT * FROM ${table} ORDER BY name ASC`).all();
    return c.json({ success: true, items: results });
  });
  ra.post(`${RA}/${key}`, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!value(body, "name")) return c.json({ success: false, message: "Name is required" });
    const id = newId();
    try {
      await c.env.DB.prepare(`INSERT INTO ${table} (_id, ${cols.join(", ")}, createdAt) VALUES (?, ${cols.map(() => "?").join(", ")}, ?)`)
        .bind(id, ...cols.map((k) => value(body, k)), nowIso()).run();
    } catch (err) {
      if (unique(err)) return c.json({ success: false, message: "That name already exists" });
      throw err;
    }
    return c.json({ success: true, message: "Added", id });
  });
  ra.put(`${RA}/${key}/:id`, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const sets = [], args = [];
    for (const k of cols) if (body[k] !== undefined) {
      if (k === "name" && !value(body, k)) return c.json({ success: false, message: "Name is required" });
      sets.push(`${k} = ?`); args.push(value(body, k));
    }
    if (STATUSES.includes(body.status)) { sets.push("status = ?"); args.push(body.status); }
    if (!sets.length) return c.json({ success: false, message: "Nothing to update" });
    try {
      const r = await c.env.DB.prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE _id = ?`).bind(...args, c.req.param("id")).run();
      if (!r.meta.changes) return c.json({ success: false, message: "Not found" }, 404);
    } catch (err) {
      if (unique(err)) return c.json({ success: false, message: "That name already exists" });
      throw err;
    }
    return c.json({ success: true, message: "Updated" });
  });
  ra.delete(`${RA}/${key}/:id`, async (c) => {
    await c.env.DB.prepare(`DELETE FROM ${table} WHERE _id = ?`).bind(c.req.param("id")).run();
    return c.json({ success: true, message: "Deleted" });
  });
}

// ── System configuration + community suggestions ──
ra.get(`${RA}/community`, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s._id AS id, s.kind, s.name, s.status, s.verified, COUNT(v.userId) AS votes
     FROM research_community s LEFT JOIN research_community_votes v ON v.communityId = s._id
     GROUP BY s._id ORDER BY s.createdAt DESC LIMIT 300`
  ).all();
  return c.json({ success: true, items: results, config: await getHubConfig(c.env.DB) });
});
ra.put(`${RA}/config`, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const threshold = Number(b.threshold);
  const parts = String(b.reminderDays ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const days = parts.map(Number);
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 1000) return c.json({ success: false, message: "Threshold must be a whole number from 1 to 1000" });
  if (!days.length || days.length > 10 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) return c.json({ success: false, message: "Use whole days separated by commas, e.g. 14,7,3,1,0" });
  const put = (key, v) => c.env.DB.prepare("INSERT INTO settings (key, value, updatedAt) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt").bind(key, v, nowIso());
  await c.env.DB.batch([put("rh_threshold", String(threshold)), put("rh_reminder_days", [...new Set(days)].sort((a, b) => b - a).join(","))]);
  return c.json({ success: true, message: "Configuration saved" });
});
ra.put(`${RA}/community/:id`, async (c) => {
  const { action } = await c.req.json().catch(() => ({}));
  const db = c.env.DB;
  const item = await db.prepare("SELECT * FROM research_community WHERE _id = ?").bind(c.req.param("id")).first();
  if (!item) return c.json({ success: false, message: "Not found" }, 404);
  const table = TABLES[{ programme: "programmes", campus: "campuses", department: "departments" }[item.kind]];
  if (action === "verify") {
    const added = await addOfficial(db, item.kind, item.name);
    await db.prepare(`UPDATE ${table} SET status = 'active' WHERE name = ? COLLATE NOCASE`).bind(item.name).run();
    await db.prepare("UPDATE research_community SET status = 'active', verified = 1, added = MAX(added, ?) WHERE _id = ?").bind(added ? 1 : 0, item._id).run();
  } else if (action === "deactivate" || action === "reject") {
    // Only switch off list entries that this suggestion itself created.
    if (item.added) await db.prepare(`UPDATE ${table} SET status = 'inactive' WHERE name = ? COLLATE NOCASE`).bind(item.name).run();
    await db.prepare("UPDATE research_community SET status = ?, verified = 0 WHERE _id = ?").bind(action === "reject" ? "rejected" : "inactive", item._id).run();
  } else return c.json({ success: false, message: "Unknown action" }, 400);
  return c.json({ success: true, message: "Updated" });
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
