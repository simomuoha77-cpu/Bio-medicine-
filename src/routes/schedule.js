import { Hono } from "hono";
import { userAuth } from "../lib/auth.js";
import { newId, nowIso } from "../lib/util.js";

const sched = new Hono();
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const shape = (r) => ({ ...r, completed: !!r.completed });

sched.get("/api/schedule", userAuth, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM schedules WHERE userId = ? ORDER BY createdAt ASC").bind(c.get("user")._id).all();
  return c.json({ success: true, items: results.map(shape) });
});

sched.post("/api/schedule", userAuth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const title = String(b.title || "").trim().slice(0, 200);
  const day = String(b.day || "");
  if (!title || !day) return c.json({ success: false, message: "Title and day are required" });
  if (!DAYS.includes(day)) return c.json({ success: false, message: "Invalid day" });
  const item = { _id: newId(), userId: c.get("user")._id, title, day, time: String(b.time || "").slice(0, 10), notes: String(b.notes || "").slice(0, 1000), completed: 0, completedAt: null, createdAt: nowIso() };
  await c.env.DB.prepare("INSERT INTO schedules (_id, userId, title, day, time, notes, completed, completedAt, createdAt) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(item._id, item.userId, item.title, item.day, item.time, item.notes, 0, null, item.createdAt).run();
  return c.json({ success: true, item: shape(item) });
});

sched.put("/api/schedule/:id/toggle", userAuth, async (c) => {
  const db = c.env.DB;
  const row = await db.prepare("SELECT * FROM schedules WHERE _id = ? AND userId = ?").bind(c.req.param("id"), c.get("user")._id).first();
  if (!row) return c.json({ success: false, message: "Not found" });
  const completed = row.completed ? 0 : 1;
  const completedAt = completed ? nowIso() : null;
  await db.prepare("UPDATE schedules SET completed = ?, completedAt = ? WHERE _id = ?").bind(completed, completedAt, row._id).run();
  return c.json({ success: true, item: shape({ ...row, completed, completedAt }) });
});

sched.delete("/api/schedule/:id", userAuth, async (c) => {
  await c.env.DB.prepare("DELETE FROM schedules WHERE _id = ? AND userId = ?").bind(c.req.param("id"), c.get("user")._id).run();
  return c.json({ success: true });
});

// Completions per day over the last 14 days (study-activity graph)
sched.get("/api/schedule/stats", userAuth, async (c) => {
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const { results } = await c.env.DB.prepare("SELECT completedAt FROM schedules WHERE userId = ? AND completed = 1 AND completedAt >= ?").bind(c.get("user")._id, since).all();
  const byDay = {};
  results.forEach((r) => {
    const k = r.completedAt.slice(0, 10);
    byDay[k] = (byDay[k] || 0) + 1;
  });
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    days.push({ date: key, label: d.toLocaleDateString("en-US", { weekday: "short" }), count: byDay[key] || 0 });
  }
  return c.json({ success: true, days });
});

export default sched;
