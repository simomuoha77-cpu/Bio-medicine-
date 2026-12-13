import { Hono } from "hono";
import { adminAuth, rateLimit, rateLimitBlocked, rateLimitStrike, logActivity } from "../lib/auth.js";
import { newId, nowIso, hmacHex, sha256Hex, clientIp, randomInt, weekStart, clamp, parseJsonSafe } from "../lib/util.js";
import { publicInstrument, INSTRUMENT_VERSION, ALL_ITEMS, SCALES, ELIGIBLE_CADRES } from "../burnout/instrument.js";
import { validateSubmission, scoreAnswers, toRow } from "../burnout/scoring.js";
import { buildAnalytics } from "../burnout/analytics.js";
import { isCrisis, CRISIS_REPLY, coachReply, planReply, reportDraft, REPORT_SECTIONS } from "../burnout/ai.js";

const bur = new Hono();

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0, 1
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const codeHash = (env, code) => hmacHex(env.JWT_SECRET, `survey-code:${normCode(code)}`);
const fmtCode = (raw) => `${raw.slice(0, 4)}-${raw.slice(4)}`;
function genCode() {
  let s = "";
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

const getSetting = async (db, key) => (await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first())?.value ?? null;
const putSetting = (db, key, value) =>
  db.prepare("INSERT INTO settings (key, value, updatedAt) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt").bind(key, String(value), nowIso());

async function studyConfig(env) {
  const [open, roster, facility] = await Promise.all([getSetting(env.DB, "burnout_open"), getSetting(env.DB, "burnout_roster_size"), getSetting(env.DB, "burnout_facility")]);
  return { open: open !== "false", rosterSize: parseInt(roster || "0", 10) || 0, facility: facility || env.SURVEY_FACILITY || "" };
}

/** Throttle key that never stores a raw IP address. */
const ipKey = async (c, scope) => `${scope}:${(await sha256Hex(clientIp(c) + c.env.JWT_SECRET)).slice(0, 16)}`;

const tooBig = (c) => parseInt(c.req.header("content-length") || "0", 10) > 64 * 1024;

// ═══════════════════════════ PUBLIC (no sign-in, nothing identifying is collected) ═══════════════════════════

bur.get("/api/burnout/instrument", async (c) => {
  const cfg = await studyConfig(c.env);
  c.header("Cache-Control", "public, max-age=300");
  return c.json({ success: true, ...publicInstrument(), open: cfg.open, facility: cfg.facility });
});

bur.post("/api/burnout/verify-code", async (c) => {
  // Only FAILED guesses count: a whole ward may share one hospital IP, but guessing a code must stay impractical.
  const key = await ipKey(c, "svc");
  if (await rateLimitBlocked(c, key, 25)) return c.json({ success: false, message: "Too many wrong codes. Please wait a few minutes and try again." }, 429);
  const { code } = await c.req.json().catch(() => ({}));
  if (normCode(code).length !== 8) return c.json({ success: false, message: "Enter your 8-character access code." });
  const row = await c.env.DB.prepare("SELECT usedWeek, expiresOn FROM survey_codes WHERE codeHash = ?").bind(await codeHash(c.env, code)).first();
  if (!row) {
    await rateLimitStrike(c, key, 1800);
    return c.json({ success: false, message: "That code isn't valid. Check it and try again." });
  }
  if (row.usedWeek) return c.json({ success: false, message: "This code has already been used." });
  if (row.expiresOn < nowIso().slice(0, 10)) return c.json({ success: false, message: "This code has expired. Ask the researcher for a new one." });
  return c.json({ success: true });
});

// Private self-check: scored and returned, never stored.
bur.post("/api/burnout/self-check", async (c) => {
  if (tooBig(c)) return c.json({ success: false, message: "Request too large" }, 413);
  const rl = await rateLimit(c, await ipKey(c, "ssc"), 300, 3600);
  if (rl.limited) return c.json({ success: false, message: "Too many requests. Try again later." }, 429);
  const body = await c.req.json().catch(() => ({}));
  const v = validateSubmission(body, "selfcheck");
  if (!v.ok) return c.json({ success: false, message: v.errors[0], errors: v.errors }, 400);
  return c.json({ success: true, saved: false, result: scoreAnswers(v.answers) });
});

// Research submission: consumes a one-time code and stores the answers with NO link back to the code.
bur.post("/api/burnout/submit", async (c) => {
  if (tooBig(c)) return c.json({ success: false, message: "Request too large" }, 413);
  const cfg = await studyConfig(c.env);
  if (!cfg.open) return c.json({ success: false, message: "This study is not accepting responses right now." }, 403);

  const subKey = await ipKey(c, "ssub");
  if (await rateLimitBlocked(c, subKey, 25)) return c.json({ success: false, message: "Too many invalid attempts. Try again later." }, 429);

  const body = await c.req.json().catch(() => ({}));
  if (body.consent !== true) return c.json({ success: false, message: "Informed consent is required to take part." }, 400);
  if (body.worksInED !== true) return c.json({ success: false, message: "This study is for staff currently working in the Emergency Department." }, 400);
  if (normCode(body.code).length !== 8) return c.json({ success: false, message: "Enter your 8-character access code." }, 400);

  const v = validateSubmission(body, "research");
  if (!v.ok) return c.json({ success: false, message: v.errors[0], errors: v.errors }, 400);

  const scored = scoreAnswers(v.answers);
  const row = toRow(scored, v.profile);
  const hash = await codeHash(c.env, body.code);
  const week = weekStart();
  const today = nowIso().slice(0, 10);
  const db = c.env.DB;

  // Insert first (only succeeds while the code is valid & unused), then burn the code — one atomic batch.
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO survey_responses
          (_id, submittedWeek, isPilot, instrumentVer, cadre, ageBand, experienceBand, hoursBand, nightsBand,
           exhaustion, mentalDistance, lowEfficacy, burnoutTotal, who5, demands, resources, copingActive, copingAvoidant,
           answers, strategies, suggestion)
         SELECT ?, ?, sc.isPilot, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         FROM survey_codes sc WHERE sc.codeHash = ? AND sc.usedWeek IS NULL AND sc.expiresOn >= ?`
      )
      .bind(
        newId(), week, INSTRUMENT_VERSION, row.cadre, row.ageBand, row.experienceBand, row.hoursBand, row.nightsBand,
        row.exhaustion, row.mentalDistance, row.lowEfficacy, row.burnoutTotal, row.who5, row.demands, row.resources, row.copingActive, row.copingAvoidant,
        JSON.stringify(v.answers), JSON.stringify(v.strategies), v.suggestion,
        hash, today
      ),
    db.prepare("UPDATE survey_codes SET usedWeek = ? WHERE codeHash = ? AND usedWeek IS NULL AND expiresOn >= ?").bind(week, hash, today),
  ]);

  if (results[0].meta.changes !== 1) {
    await rateLimitStrike(c, subKey, 1800);
    return c.json({ success: false, message: "That access code is invalid, expired or already used." }, 400);
  }
  c.executionCtx.waitUntil(logActivity(db, "survey_submit", "Anonymous survey response received")); // no identifiers
  return c.json({ success: true, saved: true, result: scored });
});


// ───────────── AI features (nothing is stored; only server-scored numbers reach the model) ─────────────
const scoreIfValid = (answers) => {
  if (!answers || typeof answers !== "object") return null;
  const v = validateSubmission({ answers }, "selfcheck");
  return v.ok ? scoreAnswers(v.answers) : null;
};
const aiFail = (c, e) => c.json({ success: false, message: e?.message === "AI is not configured" ? "The AI coach isn't switched on yet. Ask the administrator to add the AI key." : "The AI coach is busy right now. Please try again in a moment." }, 503);

bur.post("/api/burnout/ai/coach", async (c) => {
  if (tooBig(c)) return c.json({ success: false, message: "Request too large" }, 413);
  const body = await c.req.json().catch(() => ({}));
  const message = String(body.message || "").trim().slice(0, 1500);
  if (!message) return c.json({ success: false, message: "Type a message first." }, 400);
  const rl = await rateLimit(c, await ipKey(c, "coach"), 60, 3600);
  if (rl.limited) return c.json({ success: false, message: "You're sending messages quickly. Please wait a few minutes." }, 429);
  // Safety first: never route a crisis message through normal coaching.
  if (isCrisis(message)) return c.json({ success: true, crisis: true, answer: CRISIS_REPLY });
  try {
    const answer = await coachReply(c.env, { message, history: Array.isArray(body.history) ? body.history : [], result: scoreIfValid(body.answers) });
    return c.json({ success: true, answer });
  } catch (e) {
    return aiFail(c, e);
  }
});

bur.post("/api/burnout/ai/plan", async (c) => {
  if (tooBig(c)) return c.json({ success: false, message: "Request too large" }, 413);
  const body = await c.req.json().catch(() => ({}));
  const result = scoreIfValid(body.answers);
  if (!result) return c.json({ success: false, message: "Complete the self-check first so the plan can match your results." }, 400);
  const rl = await rateLimit(c, await ipKey(c, "plan"), 15, 3600);
  if (rl.limited) return c.json({ success: false, message: "Too many plans requested. Try again later." }, 429);
  try {
    return c.json({ success: true, plan: await planReply(c.env, result) });
  } catch (e) {
    return aiFail(c, e);
  }
});

// ═══════════════════════════ ADMIN (researcher) ═══════════════════════════
const AB = "/api/mbx9k/burnout";
bur.use(`${AB}/*`, adminAuth);

const datasetFlag = (c) => (c.req.query("dataset") === "pilot" ? 1 : 0);

async function loadRows(db, isPilot) {
  const { results } = await db.prepare("SELECT * FROM survey_responses WHERE isPilot = ? ORDER BY submittedWeek, _id").bind(isPilot).all();
  return results.map((r) => ({ ...r, answers: parseJsonSafe(r.answers, {}), strategies: parseJsonSafe(r.strategies, {}) }));
}

bur.get(`${AB}/overview`, async (c) => {
  const db = c.env.DB;
  const today = nowIso().slice(0, 10);
  const [cfg, codes, resp] = await Promise.all([
    studyConfig(c.env),
    db.prepare(`SELECT isPilot, COUNT(*) AS issued, SUM(usedWeek IS NOT NULL) AS used,
                SUM(usedWeek IS NULL AND expiresOn < ?) AS expired FROM survey_codes GROUP BY isPilot`).bind(today).all(),
    db.prepare("SELECT isPilot, COUNT(*) AS n FROM survey_responses GROUP BY isPilot").all(),
  ]);
  const pick = (rows, flag, key) => rows.find((r) => r.isPilot === flag)?.[key] || 0;
  const mk = (flag) => {
    const issued = pick(codes.results, flag, "issued"), used = pick(codes.results, flag, "used"), expired = pick(codes.results, flag, "expired");
    return { issued, used, expired, active: issued - used - expired, responses: pick(resp.results, flag, "n") };
  };
  return c.json({ success: true, config: cfg, live: mk(0), pilot: mk(1), eligibleCadres: ELIGIBLE_CADRES, instrumentVersion: INSTRUMENT_VERSION });
});

bur.post(`${AB}/settings`, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const db = c.env.DB;
  const stmts = [];
  if ("rosterSize" in b) stmts.push(putSetting(db, "burnout_roster_size", clamp(parseInt(b.rosterSize, 10) || 0, 0, 5000)));
  if ("open" in b) stmts.push(putSetting(db, "burnout_open", b.open ? "true" : "false"));
  if ("facility" in b) stmts.push(putSetting(db, "burnout_facility", String(b.facility || "").slice(0, 120)));
  if (stmts.length) await db.batch(stmts);
  return c.json({ success: true, config: await studyConfig(c.env) });
});

// Generates one-time codes. They are shown ONCE — only salted hashes are stored.
bur.post(`${AB}/codes`, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const count = clamp(parseInt(b.count, 10) || 0, 1, 200);
  const days = clamp(parseInt(b.expiresDays, 10) || 60, 1, 365);
  const isPilot = b.pilot ? 1 : 0;
  const issuedOn = weekStart();
  const expiresOn = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const db = c.env.DB;

  const codes = new Set();
  while (codes.size < count) codes.add(genCode());
  const list = [...codes];
  const hashes = await Promise.all(list.map((x) => codeHash(c.env, x)));
  const stmt = db.prepare("INSERT OR IGNORE INTO survey_codes (codeHash, isPilot, issuedOn, expiresOn) VALUES (?,?,?,?)");
  for (let i = 0; i < hashes.length; i += 50) await db.batch(hashes.slice(i, i + 50).map((h) => stmt.bind(h, isPilot, issuedOn, expiresOn)));
  await logActivity(db, "survey_codes", `Generated ${count} ${isPilot ? "pilot" : "live"} survey codes`, "admin001");
  return c.json({ success: true, pilot: !!isPilot, expiresOn, codes: list.map(fmtCode) });
});

bur.post(`${AB}/codes/revoke-unused`, async (c) => {
  const flag = c.req.query("dataset") === "pilot" ? 1 : 0;
  const r = await c.env.DB.prepare("DELETE FROM survey_codes WHERE usedWeek IS NULL AND isPilot = ?").bind(flag).run();
  return c.json({ success: true, revoked: r.meta.changes });
});

bur.get(`${AB}/analytics`, async (c) => {
  const flag = datasetFlag(c);
  const [rows, cfg] = await Promise.all([loadRows(c.env.DB, flag), studyConfig(c.env)]);
  return c.json({ success: true, dataset: flag ? "pilot" : "live", analytics: buildAnalytics(rows, { rosterSize: flag ? 0 : cfg.rosterSize }) });
});


// AI research assistant: drafts write-up sections from the AGGREGATED analytics only.
bur.post(`${AB}/ai/report`, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const section = String(b.section || "");
  if (!REPORT_SECTIONS[section]) return c.json({ success: false, message: "Unknown section", sections: Object.keys(REPORT_SECTIONS) }, 400);
  const flag = b.dataset === "pilot" ? 1 : 0;
  const [rows, cfg] = await Promise.all([loadRows(c.env.DB, flag), studyConfig(c.env)]);
  const analytics = buildAnalytics(rows, { rosterSize: flag ? 0 : cfg.rosterSize });
  if (analytics.withheld) return c.json({ success: false, message: analytics.message }, 400);
  try {
    const text = await reportDraft(c.env, analytics, section, cfg.facility);
    await logActivity(c.env.DB, "survey_ai_report", `AI draft: ${section} (${flag ? "pilot" : "live"}, n=${analytics.n})`, "admin001");
    return c.json({ success: true, section, n: analytics.n, text });
  } catch (e) {
    return aiFail(c, e);
  }
});

// ── CSV export (for SPSS / R / Excel) ──
const csvCell = (v) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas in free text
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

bur.get(`${AB}/export`, async (c) => {
  const flag = datasetFlag(c);
  const rows = await loadRows(c.env.DB, flag);
  const fixed = ["_id", "submittedWeek", "isPilot", "instrumentVer", "cadre", "ageBand", "experienceBand", "hoursBand", "nightsBand", "exhaustion", "mentalDistance", "lowEfficacy", "burnoutTotal", "who5", "demands", "resources", "copingActive", "copingAvoidant"];
  const answerIds = ALL_ITEMS.filter((i) => !i.id.startsWith("st")).map((i) => i.id);
  const stratIds = ALL_ITEMS.filter((i) => i.id.startsWith("st")).map((i) => i.id);
  const out = [[...fixed, ...answerIds, ...stratIds, "suggestion"]];
  for (const r of rows) out.push([...fixed.map((k) => r[k]), ...answerIds.map((k) => r.answers[k]), ...stratIds.map((k) => r.strategies[k]), r.suggestion]);
  await logActivity(c.env.DB, "survey_export", `Exported ${rows.length} ${flag ? "pilot" : "live"} responses`, "admin001");
  return new Response("\ufeff" + csv(out), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="burnout-${flag ? "pilot" : "live"}-responses.csv"`, "Cache-Control": "no-store" },
  });
});

bur.get(`${AB}/codebook`, async () => {
  const out = [["variable", "section", "item_text", "scale", "min", "max", "value_labels", "reverse_scored"]];
  for (const i of ALL_ITEMS) {
    const sc = SCALES[i.scale];
    out.push([i.id, i.section, i.text, i.scale, sc.min, sc.max, sc.labels.map((l, k) => `${sc.min + k}=${l}`).join("; "), i.reverse ? "yes" : "no"]);
  }
  const derived = [
    ["exhaustion", "derived", "Mean of ex1–ex6", "frequency", 0, 4, "higher = more exhausted", "no"],
    ["mentalDistance", "derived", "Mean of md1–md6", "frequency", 0, 4, "higher = more distant", "no"],
    ["lowEfficacy", "derived", "4 − mean of pe1–pe6", "frequency", 0, 4, "higher = lower efficacy", "yes (pe items)"],
    ["burnoutTotal", "derived", "Mean of the three dimensions", "frequency", 0, 4, "higher = more burnout", "no"],
    ["who5", "derived", "Sum of wb1–wb5 × 4", "who5", 0, 100, "<50 low well-being; ≤28 very low", "no"],
    ["demands", "derived", "Mean of jd1–jd7", "agree", 1, 5, "higher = heavier demands", "no"],
    ["resources", "derived", "Mean of jr1–jr7", "agree", 1, 5, "higher = more resources", "no"],
    ["copingActive", "derived", "Mean of ca1–ca5", "frequency", 0, 4, "", "no"],
    ["copingAvoidant", "derived", "Mean of cv1–cv5", "frequency", 0, 4, "", "no"],
  ];
  return new Response("\ufeff" + csv([...out, ...derived]), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="burnout-codebook.csv"' } });
});

// Pilot data can be wiped freely; live data needs an explicit confirmation phrase.
bur.delete(`${AB}/responses`, async (c) => {
  const flag = datasetFlag(c);
  if (!flag && c.req.query("confirm") !== "DELETE LIVE DATA") return c.json({ success: false, message: 'Type "DELETE LIVE DATA" to confirm deleting the live dataset.' }, 400);
  const r = await c.env.DB.prepare("DELETE FROM survey_responses WHERE isPilot = ?").bind(flag).run();
  await logActivity(c.env.DB, "survey_delete", `Deleted ${r.meta.changes} ${flag ? "pilot" : "live"} responses`, "admin001");
  return c.json({ success: true, deleted: r.meta.changes });
});

export default bur;
