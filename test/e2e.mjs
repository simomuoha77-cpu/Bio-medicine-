// End-to-end smoke test against `wrangler dev` (local D1 + R2). Usage: node test/e2e.mjs http://127.0.0.1:8787
import assert from "node:assert/strict";
import { SECTIONS } from "../src/burnout/instrument.js";
const BASE = process.argv[2] || "http://127.0.0.1:8787";
const j = async (path, opt = {}) => { const r = await fetch(BASE + path, opt); const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; } return { status: r.status, body: b, headers: r.headers }; };
const post = (p, body, h = {}) => j(p, { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify(body) });
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);

// static + health
assert.equal((await j("/api/ping")).body.status, "ok"); ok("worker health");
for (const p of ["/", "/login", "/dashboard", "/burnout", "/burnout-admin", "/about"]) { const r = await j(p); assert.equal(r.status, 200, p); assert.match(String(r.body), /<html/i, p); }
ok("static pages served (/, /login, /dashboard, /burnout, /burnout-admin, /about)");
assert.equal((await j("/api/categories")).body.categories.length, 6); ok("D1 seeded categories");

// admin
assert.equal((await post("/api/mbx9k/auth", { email: "admin@test.local", password: "bad", secretKey: "sekret" })).status, 401);
assert.equal((await post("/api/mbx9k/auth", { email: "admin@test.local", password: "AdminPass123", secretKey: "wrong" })).status, 401); ok("admin rejects bad password / bad secret");
const forged = Buffer.from("admin001:" + Date.now()).toString("base64");
assert.equal((await j("/api/mbx9k/stats", { headers: { "x-admin-token": forged } })).status, 401); ok("old forgeable base64 admin token is rejected");
const A = (await post("/api/mbx9k/auth", { email: "admin@test.local", password: "AdminPass123", secretKey: "sekret" })).body.token; assert.ok(A);
const ah = { "x-admin-token": A }; ok("admin login (JWT)");

// user lifecycle
const email = "student@test.local";
assert.equal((await post("/register", { username: "Stu", email, password: "secret1" })).body.success, true);
assert.equal((await post("/login", { email, password: "secret1" })).body.needsVerification, true); ok("register → login blocked until email verified");
await post("/api/verify-email", { email, otp: "000000" });
// (no mail provider in test: mark verified directly through admin-visible DB path)
const { execSync } = await import("node:child_process");
execSync(`npx wrangler d1 execute medical --local --command "UPDATE users SET emailVerified=1 WHERE email='${email}'"`, { stdio: "ignore" });
const lg = await post("/login", { email, password: "secret1" }); assert.ok(lg.body.token); const U = { "x-user-token": lg.body.token }; ok("verified user logs in (JWT)");
assert.equal((await j("/api/ai/points", { headers: { "x-user-token": Buffer.from("x:1").toString("base64") } })).status, 401); ok("forged user token rejected");
assert.equal((await j("/api/ai/points", { headers: U })).body.points, 5); ok("AI points = 5");
assert.equal((await post("/api/ai/ask", { message: "hi" }, U)).body.success, false);
assert.equal((await j("/api/ai/points", { headers: U })).body.points, 5); ok("AI failure (no key) refunds the point");
const sch = await post("/api/schedule", { title: "Anatomy", day: "Monday", time: "09:00" }, U); assert.equal(sch.body.item.completed, false);
assert.equal((await j(`/api/schedule/${sch.body.item._id}/toggle`, { method: "PUT", headers: U })).body.item.completed, true); ok("schedule CRUD + boolean mapping");

// upload / R2 / paywall
const cats = (await j("/api/categories")).body.categories;
const mk = (price) => { const f = new FormData(); f.append("pdf", new File([new Uint8Array(2000).fill(37)], "notes.pdf", { type: "application/pdf" })); f.append("title", "Test Notes " + price); f.append("category", cats[0]._id); f.append("price", String(price)); return f; };
const free = (await j("/api/mbx9k/pdfs", { method: "POST", headers: ah, body: mk(0) })).body.pdf;
const paid = (await j("/api/mbx9k/pdfs", { method: "POST", headers: ah, body: mk(50) })).body.pdf; assert.ok(free._id && paid._id); ok("admin upload → KV + D1");
const list = (await j("/api/pdfs?search=Test")).body; assert.equal(list.total, 2); ok("catalogue search");
const dl = await fetch(`${BASE}/api/pdfs/${free._id}/download`); assert.equal(dl.status, 200); assert.equal((await dl.arrayBuffer()).byteLength, 2000); ok("free download streams from KV");
const prev = await fetch(`${BASE}/api/pdfs/${free._id}/preview`); assert.equal(prev.status, 200); assert.equal(prev.headers.get("content-type"), "application/pdf"); assert.equal((await prev.arrayBuffer()).byteLength, 2000); ok("preview streams inline from KV");
assert.equal((await fetch(`${BASE}/api/pdfs/${paid._id}/download`)).status, 401);
assert.equal((await fetch(`${BASE}/api/pdfs/${paid._id}/download?t=${lg.body.token}`)).status, 402); ok("paid file blocked: anonymous 401, unpaid 402");
assert.equal((await post("/api/mpesa/callback/wrong", { Body: {} })).body.ResultCode, 0);
execSync(`npx wrangler d1 execute medical --local --command "INSERT INTO payments (_id,userId,pdfId,amount,phone,checkoutRequestId,status,createdAt) VALUES ('p1','${lg.body.user.id}','${paid._id}',50,'254700000000','ws_CO_1','pending',datetime('now'))"`, { stdio: "ignore" });
await post("/api/mpesa/callback/cb-secret", { Body: { stkCallback: { CheckoutRequestID: "ws_CO_1", ResultCode: 0, CallbackMetadata: { Item: [{ Name: "Amount", Value: 50 }, { Name: "MpesaReceiptNumber", Value: "ABC123" }] } } } });
assert.equal((await fetch(`${BASE}/api/pdfs/${paid._id}/download?t=${lg.body.token}`)).status, 200); ok("M-Pesa callback (secret URL) unlocks paid download");

// ───── burnout module ─────
const ins = (await j("/api/burnout/instrument")).body; assert.equal(ins.sections.length, 8); ok("instrument served");
assert.equal((await j("/api/mbx9k/burnout/overview")).status, 401); ok("researcher endpoints need admin");
const answers = (seed, withStrat = true) => { const a = {}; for (const s of SECTIONS) { if (!withStrat && !s.modes.includes("selfcheck")) continue; for (const it of s.items) { const sc = ins.scales[it.scale || s.scale]; a[it.id] = sc.min + ((seed + it.id.charCodeAt(1) + it.id.charCodeAt(2)) % (sc.max - sc.min + 1)); } } return a; };
const sc = await post("/api/burnout/self-check", { answers: answers(1, false) }); assert.equal(sc.body.saved, false); assert.ok(sc.body.result.feedback.length); ok("self-check scored, not stored");
assert.equal((await post("/api/burnout/self-check", { answers: { ex1: 1 } })).status, 400); ok("self-check validates");

const gen = (await post("/api/mbx9k/burnout/codes", { count: 12, pilot: false }, ah)).body; assert.equal(gen.codes.length, 12);
const pil = (await post("/api/mbx9k/burnout/codes", { count: 6, pilot: true }, ah)).body; ok("12 live + 6 pilot codes generated");
const dbCodes = execSync(`npx wrangler d1 execute medical --local --json --command "SELECT codeHash FROM survey_codes LIMIT 1"`).toString(); assert.ok(!dbCodes.includes(gen.codes[0].replace("-", "")) ); ok("codes stored hashed only");
assert.equal((await post("/api/burnout/verify-code", { code: "AAAA-BBBB" })).body.success, false);
assert.equal((await post("/api/burnout/verify-code", { code: gen.codes[0] })).body.success, true); ok("code verification");

const cadres = ["doctor", "nurse", "nurse", "paramedic", "clinical_officer", "nurse", "nurse", "doctor", "doctor", "nurse", "paramedic", "doctor"];
const prof = (i) => ({ cadre: cadres[i], ageBand: i % 2 ? "25–29" : "30–34", experienceBand: "5–9 years", hoursBand: "49–60", nightsBand: i % 3 ? "5–8" : "9–12" });
const sub = (code, i, extra = {}) => post("/api/burnout/submit", { code, consent: true, worksInED: true, profile: prof(i), answers: answers(i * 3), suggestion: i === 1 ? "More nurses on night shift" : "", ...extra });
assert.equal((await sub(gen.codes[0], 0, { consent: false })).status, 400);
assert.equal((await sub(gen.codes[0], 0, { worksInED: false })).status, 400); ok("consent + eligibility enforced");
const first = await sub(gen.codes[0], 0); assert.equal(first.body.saved, true); assert.ok(first.body.result.burnout.total >= 0);
assert.equal((await sub(gen.codes[0], 0)).status, 400); ok("code works once; replay rejected");
const race = await Promise.all([sub(gen.codes[1], 1), sub(gen.codes[1], 1), sub(gen.codes[1], 1)]); assert.equal(race.filter((r) => r.body.saved).length, 1); ok("concurrent replays: exactly one accepted");
for (let i = 2; i < 12; i++) assert.equal((await sub(gen.codes[i], i)).body.saved, true);
for (let i = 0; i < 6; i++) assert.equal((await sub(pil.codes[i], i)).body.saved, true); ok("12 live + 6 pilot responses submitted");

const linkCols = execSync(`npx wrangler d1 execute medical --local --json --command "PRAGMA table_info(survey_responses)"`).toString(); assert.ok(!/code|userId|ip/i.test(linkCols.replace(/"name":\s*"(copingActive|copingAvoidant)"/g, ""))); ok("response table has no code/user/IP columns");

const an = (await j("/api/mbx9k/burnout/analytics?dataset=live", { headers: ah })).body.analytics;
assert.equal(an.n, 12); assert.equal(an.withheld, false); assert.ok(an.findings.length >= 8); assert.ok(an.reliability.every((r) => "alpha" in r)); ok(`analytics n=${an.n}: ${an.findings.length} findings, ${an.associations.length} associations`);
console.log("     sample finding →", an.findings[0]);
const csv = await fetch(`${BASE}/api/mbx9k/burnout/export?dataset=live`, { headers: ah }); const text = await csv.text(); assert.equal(text.split("\r\n").filter(Boolean).length, 13); assert.match(text, /More nurses/); ok("CSV export (12 rows + header)");
assert.equal((await post("/api/mbx9k/burnout/settings", { open: false }, ah)).body.config.open, false);
assert.equal((await sub("ZZZZ-ZZZZ", 0)).status, 403); await post("/api/mbx9k/burnout/settings", { open: true }, ah); ok("study can be closed");
assert.equal((await j("/api/mbx9k/burnout/responses?dataset=live", { method: "DELETE", headers: ah })).status, 400);
assert.equal((await j("/api/mbx9k/burnout/responses?dataset=pilot", { method: "DELETE", headers: ah })).body.deleted, 6); ok("live delete needs confirmation; pilot wipe works");

// ───── AI features (no Gemini key in this test environment, so the model path itself is covered by unit tests with a mock) ─────
const coach = (body) => post("/api/burnout/ai/coach", body);
const cr = await coach({ message: "I just want to die" }); assert.equal(cr.status, 200); assert.equal(cr.body.crisis, true); assert.match(cr.body.answer, /1199/); assert.match(cr.body.answer, /0722 178 177/); ok("coach: crisis message gets support numbers (no AI call needed)");
assert.equal((await coach({ message: "" })).status, 400);
const cn = await coach({ message: "I am tired after night shifts" }); assert.equal(cn.status, 503); assert.match(cn.body.message, /isn't switched on/); ok("coach: clear message when AI key is missing");
assert.equal((await post("/api/burnout/ai/plan", { answers: { ex1: 1 } })).status, 400);
assert.equal((await post("/api/burnout/ai/plan", { answers: answers(2, false) })).status, 503); ok("plan: validates answers, then needs AI key");
assert.equal((await post("/api/mbx9k/burnout/ai/report", { section: "results" })).status, 401); ok("AI report needs admin sign-in");
assert.equal((await post("/api/mbx9k/burnout/ai/report", { section: "nope" }, ah)).status, 400);
const wr = await post("/api/mbx9k/burnout/ai/report", { section: "results", dataset: "pilot" }, ah); assert.equal(wr.status, 400); assert.match(wr.body.message, /withheld/);
const lr = await post("/api/mbx9k/burnout/ai/report", { section: "discussion", dataset: "live" }, ah); assert.equal(lr.status, 503); ok("AI report: small-n is withheld; live data reaches the AI step");
const pg = await j("/burnout.html"); assert.match(String(pg.body), /AI coach/); const th = await j("/theme.js"); assert.match(String(th.body), /bm_theme/); ok("burnout page has AI coach tab; theme.js served");
console.log(`\nALL ${n} CHECKS PASSED`);
