import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";

import auth from "./routes/auth.js";
import library from "./routes/library.js";
import ai from "./routes/ai.js";
import mpesa from "./routes/mpesa.js";
import schedule from "./routes/schedule.js";
import admin from "./routes/admin.js";
import burnout from "./routes/burnout.js";
import research from "./routes/research.js";
import researchAdmin from "./routes/research-admin.js";
import { sendDeadlineReminders } from "./research/reminders.js";

const app = new Hono();

app.use("*", secureHeaders({ xFrameOptions: "SAMEORIGIN", referrerPolicy: "strict-origin-when-cross-origin" }));
// The frontend is same-origin, so CORS is only needed for external API consumers (e.g. the Android app).
app.use("/api/*", cors({ origin: (o) => o || "*", allowHeaders: ["Content-Type", "x-user-token", "x-admin-token"], allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], maxAge: 86400 }));

app.get("/api/ping", (c) => c.json({ status: "ok", time: new Date().toISOString() }));
app.get("/ping", (c) => c.json({ status: "ok", time: new Date().toISOString() }));

// Legacy URL that the old server deliberately 404'd
app.get("/xadmin.html", (c) => c.text("Not found", 404));

for (const r of [auth, library, ai, mpesa, schedule, admin, burnout, research, researchAdmin]) app.route("/", r);

// Anything that reached the Worker but matched no API route:
//   GET/HEAD on /login, /register, /verify → serve the static page; otherwise JSON 404.
app.notFound(async (c) => {
  if ((c.req.method === "GET" || c.req.method === "HEAD") && !c.req.path.startsWith("/api/")) {
    const asset = await c.env.ASSETS.fetch(c.req.raw);
    return new Response(asset.body, asset); // copy: asset responses have immutable headers
  }
  return c.json({ success: false, message: "Not found" }, 404);
});

app.onError((err, c) => {
  console.error("Unhandled:", err);
  return c.json({ success: false, message: "Server error" }, 500);
});

export default {
  fetch: app.fetch,

  // Daily housekeeping (see "triggers.crons" in wrangler.jsonc)
  async scheduled(_event, env) {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET resetOtp = NULL, resetOtpExpiry = NULL WHERE resetOtpExpiry IS NOT NULL AND resetOtpExpiry < ?").bind(now),
      env.DB.prepare("UPDATE users SET verifyOtp = NULL, verifyOtpExpiry = NULL WHERE verifyOtpExpiry IS NOT NULL AND verifyOtpExpiry < ?").bind(now),
      env.DB.prepare("DELETE FROM rate_limits WHERE resetAt < ?").bind(Math.floor(Date.now() / 1000)),
      env.DB.prepare("DELETE FROM survey_codes WHERE usedWeek IS NULL AND expiresOn < date('now', '-30 days')"),
    ]);
    try { console.log("research reminders:", JSON.stringify(await sendDeadlineReminders(env))); } catch (e) { console.error("reminders failed:", e.message); }
  },
};
