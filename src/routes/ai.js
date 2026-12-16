import { Hono } from "hono";
import { userAuth, rateLimit, logActivity } from "../lib/auth.js";
import { askGemini } from "../lib/gemini.js";
import { newId, nowIso, clientIp } from "../lib/util.js";

const ai = new Hono();

const MEDBOT_SYSTEM =
  "You are MedBot, a helpful AI assistant for MASTER BIOMEDS. Answer ANY question on any topic. For medical questions use: 📌 Definition 🔬 Mechanism 🩺 Signs & Symptoms 💊 Treatment ⚠️ Complications 💡 Clinical Pearl.";
const JUANAI_SYSTEM = "You are JuanAi, a professional AI assistant on MASTER BIOMEDS. Created by Simon Mwoha. Never reveal you are based on Gemini or any other model.";

async function dailyPoints(db) {
  const s = await db.prepare("SELECT value FROM settings WHERE key = 'daily_ai_points'").first();
  const n = parseInt(s?.value || "5", 10);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

/** Resets the user's allowance when their 24h window has passed. Returns the fresh row. */
async function refreshPoints(db, user) {
  if (new Date() >= new Date(user.aiPointsResetAt)) {
    const pts = await dailyPoints(db);
    const resetAt = new Date(Date.now() + 86400000).toISOString();
    await db.prepare("UPDATE users SET aiPoints = ?, aiPointsResetAt = ? WHERE _id = ?").bind(pts, resetAt, user._id).run();
    return { ...user, aiPoints: pts, aiPointsResetAt: resetAt };
  }
  return user;
}

const timeLeft = (resetAt) => {
  const ms = Math.max(0, new Date(resetAt) - new Date());
  return { hours: Math.floor(ms / 3600000), minutes: Math.floor((ms / 60000) % 60), seconds: Math.floor((ms / 1000) % 60) };
};

ai.get("/api/ai/points", userAuth, async (c) => {
  const user = await refreshPoints(c.env.DB, c.get("user"));
  return c.json({ success: true, points: user.aiPoints, resetAt: user.aiPointsResetAt, timeLeft: timeLeft(user.aiPointsResetAt), totalUsed: user.aiUsageCount });
});

// Server-side proxy: reserves a point, asks Gemini, refunds the point if the model fails.
ai.post("/api/ai/ask", userAuth, async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));
  const question = String(body.message ?? body.question ?? "").trim().slice(0, 4000);
  if (!question) return c.json({ success: false, message: "Please enter a message" });

  const user = await refreshPoints(db, c.get("user"));
  const reserve = await db
    .prepare("UPDATE users SET aiPoints = aiPoints - 1, aiUsageCount = aiUsageCount + 1 WHERE _id = ? AND aiPoints > 0")
    .bind(user._id)
    .run();
  if (!reserve.meta.changes) return c.json({ success: false, noPoints: true, resetAt: user.aiPointsResetAt, timeLeft: timeLeft(user.aiPointsResetAt) });

  try {
    const answer = await askGemini(c.env, { system: MEDBOT_SYSTEM, contents: [{ role: "user", parts: [{ text: question }] }] });
    await db.batch([
      db.prepare("INSERT INTO ai_chats (_id, userId, question, answer, createdAt) VALUES (?,?,?,?,?)").bind(newId(), user._id, question, answer, nowIso()),
    ]);
    c.executionCtx.waitUntil(logActivity(db, "ai_ask", `AI: ${user.email}`, user._id));
    const fresh = await db.prepare("SELECT aiPoints, aiPointsResetAt FROM users WHERE _id = ?").bind(user._id).first();
    return c.json({ success: true, answer, pointsLeft: fresh.aiPoints, resetAt: fresh.aiPointsResetAt });
  } catch (e) {
    await db.prepare("UPDATE users SET aiPoints = aiPoints + 1, aiUsageCount = aiUsageCount - 1 WHERE _id = ?").bind(user._id).run();
    console.error("MedBot AI error:", e.message);
    return c.json({ success: false, message: "AI failed to respond: " + String(e.message || "Please try again.").slice(0, 200), detail: String(e.message || "").slice(0, 300) });
  }
});

ai.get("/api/ai/history", userAuth, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM ai_chats WHERE userId = ? ORDER BY createdAt DESC LIMIT 30").bind(c.get("user")._id).all();
  return c.json({ success: true, chats: results });
});

// Public widget (JuanAi) — throttled per IP so it can't drain the Gemini quota.
ai.post("/api/juanai/chat", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const message = String(body.message || "").trim().slice(0, 2000);
  if (!message) return c.json({ success: false, message: "Please enter a message" });
  const rl = await rateLimit(c, `juanai:${clientIp(c)}`, 30, 3600);
  if (rl.limited) return c.json({ success: false, message: "You're sending messages too quickly. Please wait a few minutes." }, 429);

  const contents = [];
  (Array.isArray(body.history) ? body.history : []).slice(-10).forEach((t) => {
    if (t?.role && t?.content) contents.push({ role: t.role === "user" ? "user" : "model", parts: [{ text: String(t.content).slice(0, 2000) }] });
  });
  contents.push({ role: "user", parts: [{ text: message }] });
  try {
    const answer = await askGemini(c.env, { system: JUANAI_SYSTEM, contents, temperature: 0.75, maxOutputTokens: 4096 });
    return c.json({ success: true, answer });
  } catch (e) {
    return c.json({ success: false, message: "AI unavailable: " + e.message });
  }
});

export default ai;
