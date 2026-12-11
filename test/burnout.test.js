import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spearman, cronbachAlpha, tTwoSidedP, yamane } from "../src/burnout/stats.js";
import { ALL_ITEMS, SECTIONS } from "../src/burnout/instrument.js";
import { validateSubmission, scoreAnswers, levelOf } from "../src/burnout/scoring.js";
import { buildAnalytics } from "../src/burnout/analytics.js";

const ref = JSON.parse(readFileSync(new URL("./ref.json", import.meta.url)));
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("Spearman rho and p-value match SciPy", () => {
  const r = spearman(ref.x, ref.y);
  near(r.rho, ref.rho);
  near(r.p, ref.p, 1e-5);
});
test("Cronbach alpha matches SciPy/numpy", () => near(cronbachAlpha(ref.M), ref.alpha));
test("t-test p-value matches SciPy", () => near(tTwoSidedP(ref.t[0], ref.t[1]), ref.tp, 1e-8));
test("Yamane sample size", () => { assert.equal(yamane(40), 37); assert.equal(yamane(100), 80); });

const all = (v, ids = ALL_ITEMS.map((i) => i.id)) => Object.fromEntries(ids.map((id) => [id, v]));
function submission(fn) {
  const answers = {};
  for (const s of SECTIONS) for (const it of s.items) answers[it.id] = fn(it, s);
  return { answers, profile: { cadre: "nurse", ageBand: "30–34", experienceBand: "5–9 years", hoursBand: "49–60", nightsBand: "5–8" } };
}

test("scoring: worst-case answers", () => {
  const v = validateSubmission(submission((it) => (it.id.startsWith("pe") ? 0 : it.id.startsWith("wb") ? 0 : it.id.startsWith("jr") ? 1 : it.id.startsWith("st") ? 3 : it.scale === "agree" || it.id.startsWith("jd") ? 5 : 4)), "research");
  assert.ok(v.ok, v.errors.join());
  const s = scoreAnswers(v.answers);
  assert.equal(s.burnout.exhaustion, 4); assert.equal(s.burnout.lowEfficacy, 4); assert.equal(s.burnout.total, 4);
  assert.equal(s.burnout.levels.total, "high"); assert.equal(s.wellbeing.score, 0); assert.equal(s.wellbeing.band, "very_low");
  assert.equal(s.jdr.verdict, "drains");
  assert.ok(s.feedback.some((f) => f.tone === "alert"));
});
test("scoring: best-case answers", () => {
  const v = validateSubmission(submission((it) => (it.id.startsWith("pe") ? 4 : it.id.startsWith("wb") ? 5 : it.id.startsWith("jr") ? 5 : it.id.startsWith("jd") ? 1 : it.id.startsWith("cv") ? 0 : it.id.startsWith("ca") ? 4 : it.id.startsWith("st") ? 3 : 0)), "research");
  const s = scoreAnswers(v.answers);
  assert.equal(s.burnout.total, 0); assert.equal(s.wellbeing.score, 100); assert.equal(s.jdr.verdict, "refuels");
});
test("validation rejects missing, out-of-range, ineligible", () => {
  const good = submission(() => 1);
  assert.ok(!validateSubmission({ ...good, answers: { ...good.answers, ex1: 9 } }, "research").ok);
  const noAns = { ...good, answers: { ...good.answers } }; delete noAns.answers.wb3;
  assert.ok(!validateSubmission(noAns, "research").ok);
  assert.ok(!validateSubmission({ ...good, profile: { ...good.profile, cadre: "other" } }, "research").ok);
  assert.ok(!validateSubmission({ ...good, answers: { ...good.answers, ex1: 1.5 } }, "research").ok);
});
test("self-check ignores strategies/profile", () => assert.ok(validateSubmission(submission(() => 1), "selfcheck").ok === true));
test("level bands", () => { assert.equal(levelOf(1.3), "low"); assert.equal(levelOf(1.34), "moderate"); assert.equal(levelOf(2.67), "high"); });

function fakeRows(n) {
  const cadres = ["doctor", "nurse", "nurse", "paramedic", "clinical_officer"];
  return Array.from({ length: n }, (_, i) => {
    const v = validateSubmission({ ...submission((it) => ((i * 7 + it.id.charCodeAt(1) * 3 + it.id.charCodeAt(2)) % (it.scale === "frequency" ? 5 : 5)) + (["agree", "exposure", "helpful"].includes(it.scale) ? 1 : 0)), profile: { cadre: cadres[i % 5], ageBand: "30–34", experienceBand: "5–9 years", hoursBand: "49–60", nightsBand: "5–8" } }, "research");
    const s = scoreAnswers(v.answers);
    return { cadre: v.profile.cadre, ...v.profile, exhaustion: s.burnout.exhaustion, mentalDistance: s.burnout.mentalDistance, lowEfficacy: s.burnout.lowEfficacy, burnoutTotal: s.burnout.total, who5: s.wellbeing.score, demands: s.jdr.demands, resources: s.jdr.resources, copingActive: s.coping.active, copingAvoidant: s.coping.avoidant, answers: v.answers, strategies: v.strategies, suggestion: i === 0 ? "More staff please" : "" };
  });
}
test("analytics withheld below minimum n", () => { const a = buildAnalytics(fakeRows(4)); assert.equal(a.withheld, true); assert.equal(a.dims, undefined); });
test("analytics: full output and small-cell suppression", () => {
  const rows = fakeRows(23); rows[0].cadre = "doctor"; // doctors: rows 0,5,10,... (5 => visible)
  rows.forEach((r, i) => { if (i > 0 && r.cadre === "doctor") r.cadre = "nurse"; });
  const a = buildAnalytics(rows, { rosterSize: 40 });
  assert.equal(a.withheld, false); assert.equal(a.responseRate, 57.5); assert.equal(a.targetSample, 37);
  assert.ok(a.findings.length >= 8); assert.equal(a.associations.length, 22);
  const doc = a.profile.cadre.find((c) => c.value === "doctor");
  assert.equal(doc.suppressed, true, "single-respondent group must be hidden");
  assert.equal(doc.n, undefined, "hidden cell must not leak its count");
  assert.ok(a.profile.cadre.filter((c) => c.suppressed).length >= 2, "secondary suppression stops subtraction attack");
  assert.ok(!JSON.stringify(a.groups.cadre.find((g) => g.value === "doctor")).includes('"n"'));
});
