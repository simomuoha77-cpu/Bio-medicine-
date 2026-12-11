import { PROFILE, ALL_ITEMS, ITEM_BY_ID, DIMENSIONS, itemIds, ordinal, MIN_CELL, LEVEL_BANDS, SCALES } from "./instrument.js";
import { mean, sd, spearman, cronbachAlpha, yamane } from "./stats.js";
import { levelOf } from "./scoring.js";

const r2 = (n, d = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const pct = (k, n) => (n ? Math.round((k / n) * 1000) / 10 : 0);

const OUTCOMES = [
  ["exhaustion", "Exhaustion"],
  ["mentalDistance", "Mental distance"],
  ["lowEfficacy", "Low efficacy"],
  ["burnoutTotal", "Overall burnout"],
];

/**
 * Counts per category with small-cell suppression (n < MIN_CELL).
 * If only one cell is suppressed, the smallest visible cell is suppressed too,
 * otherwise it could be recovered by subtracting from the total.
 */
function distribution(rows, field, options) {
  const total = rows.length;
  const cells = options.map((o) => ({ value: o.value, label: o.label, n: rows.filter((r) => r[field] === o.value).length }));
  const hidden = new Set(cells.filter((c) => c.n > 0 && c.n < MIN_CELL).map((c) => c.value));
  if (hidden.size === 1) {
    const visible = cells.filter((c) => c.n >= MIN_CELL).sort((a, b) => a.n - b.n)[0];
    if (visible) hidden.add(visible.value);
  }
  return cells.map((c) => (hidden.has(c.value) ? { value: c.value, label: c.label, suppressed: true } : { ...c, pct: pct(c.n, total) }));
}

/** Group comparison of mean burnout & well-being, suppressing small groups. */
function groupMeans(rows, field, options) {
  const cells = options.map((o) => ({ o, g: rows.filter((r) => r[field] === o.value) }));
  const hidden = new Set(cells.filter((c) => c.g.length > 0 && c.g.length < MIN_CELL).map((c) => c.o.value));
  if (hidden.size === 1) {
    const vis = cells.filter((c) => c.g.length >= MIN_CELL).sort((a, b) => a.g.length - b.g.length)[0];
    if (vis) hidden.add(vis.o.value);
  }
  return cells
    .filter((c) => c.g.length > 0)
    .map(({ o, g }) =>
      hidden.has(o.value)
        ? { value: o.value, label: o.label, suppressed: true }
        : {
            value: o.value, label: o.label, n: g.length,
            burnoutTotal: r2(mean(g.map((r) => r.burnoutTotal))), exhaustion: r2(mean(g.map((r) => r.exhaustion))),
            mentalDistance: r2(mean(g.map((r) => r.mentalDistance))), lowEfficacy: r2(mean(g.map((r) => r.lowEfficacy))),
            who5: r2(mean(g.map((r) => r.who5)), 1),
          }
    );
}

const rho = (x, y) => {
  const s = spearman(x, y);
  return { rho: r2(s.rho, 3), p: s.p == null || !Number.isFinite(s.p) ? null : Math.round(s.p * 10000) / 10000, n: s.n };
};

/**
 * @param {Array} rows  survey_responses rows (answers/strategies as parsed objects)
 * @param {{rosterSize?:number}} opts
 */
export function buildAnalytics(rows, { rosterSize = 0 } = {}) {
  const n = rows.length;
  const base = { n, minN: MIN_CELL, rosterSize, responseRate: rosterSize ? pct(n, rosterSize) : null, targetSample: rosterSize ? yamane(rosterSize) : null };
  if (n < MIN_CELL) return { ...base, withheld: true, message: `Results are withheld until at least ${MIN_CELL} responses are in, to protect respondent confidentiality.` };

  const col = (k) => rows.map((r) => r[k]);

  // ── profile ──
  const profile = Object.fromEntries(PROFILE.map((p) => [p.id, distribution(rows, p.id, p.options)]));

  // ── burnout dimensions ──
  const dimDefs = [
    ["exhaustion", "Exhaustion", "exhaustion"],
    ["mentalDistance", "Mental distance", "mentalDistance"],
    ["lowEfficacy", "Low professional efficacy", "efficacy"],
    ["burnoutTotal", "Overall burnout", null],
  ];
  const dims = dimDefs.map(([key, label, dimKey]) => {
    const xs = col(key);
    const lv = xs.map(levelOf);
    const cnt = (l) => lv.filter((x) => x === l).length;
    let alpha = null;
    if (dimKey) {
      const ids = DIMENSIONS[dimKey].items;
      alpha = r2(cronbachAlpha(rows.map((r) => ids.map((id) => (dimKey === "efficacy" ? 4 - r.answers[id] : r.answers[id])))), 2);
    }
    return { id: key, label, mean: r2(mean(xs)), sd: r2(sd(xs)), low: pct(cnt("low"), n), moderate: pct(cnt("moderate"), n), high: pct(cnt("high"), n), alpha };
  });
  const high = (r) => [levelOf(r.exhaustion), levelOf(r.mentalDistance), levelOf(r.lowEfficacy)].filter((l) => l === "high").length;
  const prevalence = { anyHigh: pct(rows.filter((r) => high(r) >= 1).length, n), allHigh: pct(rows.filter((r) => high(r) === 3).length, n) };

  // ── well-being (WHO-5) ──
  const who = col("who5");
  const wellbeing = {
    mean: r2(mean(who), 1), sd: r2(sd(who), 1),
    pctBelow50: pct(who.filter((x) => x < 50).length, n), pctVeryLow: pct(who.filter((x) => x <= 28).length, n),
    alpha: r2(cronbachAlpha(rows.map((r) => itemIds("wb").map((id) => r.answers[id]))), 2),
  };

  // ── JD-R: drains vs refuels ──
  const itemMeans = (prefix) =>
    itemIds(prefix).map((id) => ({ id, label: ITEM_BY_ID[id].text, mean: r2(mean(rows.map((r) => r.answers[id]))) })).sort((a, b) => (prefix === "jd" ? b.mean - a.mean : a.mean - b.mean));
  const jdr = {
    demands: { mean: r2(mean(col("demands"))), sd: r2(sd(col("demands"))), alpha: r2(cronbachAlpha(rows.map((r) => itemIds("jd").map((id) => r.answers[id]))), 2) },
    resources: { mean: r2(mean(col("resources"))), sd: r2(sd(col("resources"))), alpha: r2(cronbachAlpha(rows.map((r) => itemIds("jr").map((id) => r.answers[id]))), 2) },
    pctDrainsOutweigh: pct(rows.filter((r) => r.demands - r.resources > 0.5).length, n),
    demandItems: itemMeans("jd"),     // highest first  = biggest drains
    resourceItems: itemMeans("jr"),   // lowest first   = weakest refuels
  };

  // ── associations (Spearman) — objective 1 ──
  const factorDefs = [
    ...itemIds("jd").map((id) => ({ id, group: "Job demand", label: ITEM_BY_ID[id].text, x: rows.map((r) => r.answers[id]) })),
    ...itemIds("jr").map((id) => ({ id, group: "Job resource", label: ITEM_BY_ID[id].text, x: rows.map((r) => r.answers[id]) })),
    { id: "demands", group: "Index", label: "Job demands index", x: col("demands") },
    { id: "resources", group: "Index", label: "Job resources index", x: col("resources") },
    { id: "hoursBand", group: "Work pattern", label: "Hours worked per week", x: rows.map((r) => ordinal("hoursBand", r.hoursBand)) },
    { id: "nightsBand", group: "Work pattern", label: "Night shifts per month", x: rows.map((r) => ordinal("nightsBand", r.nightsBand)) },
    { id: "ageBand", group: "Individual", label: "Age", x: rows.map((r) => ordinal("ageBand", r.ageBand)) },
    { id: "experienceBand", group: "Individual", label: "Years of experience", x: rows.map((r) => ordinal("experienceBand", r.experienceBand)) },
    { id: "copingActive", group: "Coping", label: "Active coping", x: col("copingActive") },
    { id: "copingAvoidant", group: "Coping", label: "Avoidant coping", x: col("copingAvoidant") },
  ];
  const associations = factorDefs.map((f) => ({
    id: f.id, group: f.group, label: f.label,
    vs: Object.fromEntries(OUTCOMES.map(([k]) => [k, rho(f.x, col(k))])),
  }));

  // ── burnout ↔ well-being — objective 2 ──
  const wellbeingLink = Object.fromEntries(OUTCOMES.map(([k]) => [k, rho(col(k), who)]));
  const copingLink = { active: rho(col("copingActive"), who), avoidant: rho(col("copingAvoidant"), who) };

  // ── group comparisons ──
  const groups = {
    cadre: groupMeans(rows, "cadre", PROFILE.find((p) => p.id === "cadre").options),
    ageBand: groupMeans(rows, "ageBand", PROFILE.find((p) => p.id === "ageBand").options),
    experienceBand: groupMeans(rows, "experienceBand", PROFILE.find((p) => p.id === "experienceBand").options),
    nightsBand: groupMeans(rows, "nightsBand", PROFILE.find((p) => p.id === "nightsBand").options),
  };

  // ── prevention strategies — objective 3 ──
  const strategies = itemIds("st")
    .map((id) => {
      const vals = rows.map((r) => r.strategies[id]).filter(Number.isFinite);
      return { id, label: ITEM_BY_ID[id].text, mean: r2(mean(vals)), pctHelpful: pct(vals.filter((v) => v >= 4).length, vals.length), n: vals.length };
    })
    .sort((a, b) => b.mean - a.mean);
  const suggestions = rows.map((r) => r.suggestion).filter((s) => s && s.length > 2);

  // ── reliability table (supports the pilot-test requirement in §3.0) ──
  const reliability = [
    ...dims.filter((d) => d.alpha != null).map((d) => ({ scale: d.label, items: 6, alpha: d.alpha })),
    { scale: "WHO-5 well-being", items: 5, alpha: wellbeing.alpha },
    { scale: "Job demands", items: 7, alpha: jdr.demands.alpha },
    { scale: "Job resources", items: 7, alpha: jdr.resources.alpha },
  ];

  const out = { ...base, withheld: false, profile, dims, prevalence, wellbeing, jdr, associations, wellbeingLink, copingLink, groups, strategies, suggestions, reliability };
  out.findings = buildFindings(out);
  return out;
}

const strength = (r) => { const a = Math.abs(r); return a >= 0.5 ? "strong" : a >= 0.3 ? "moderate" : "weak"; };

/** Rule-based, plain-English key findings (the "roadmap" for hospital management, §1.7.2). */
function buildFindings(a) {
  const f = [];
  const total = a.dims.find((d) => d.id === "burnoutTotal");
  f.push(`${a.prevalence.anyHigh}% of respondents (n = ${a.n}) score high on at least one burnout dimension and ${a.prevalence.allHigh}% on all three. Overall burnout averages ${total.mean}/4.`);
  const hi = [...a.dims.filter((d) => d.id !== "burnoutTotal")].sort((x, y) => y.mean - x.mean)[0];
  f.push(`The highest-scoring dimension is ${hi.label.toLowerCase()} (mean ${hi.mean}/4; ${hi.high}% in the high band).`);
  f.push(`Mean WHO-5 well-being is ${a.wellbeing.mean}/100; ${a.wellbeing.pctBelow50}% score below 50 (low well-being).`);

  const bal = a.jdr.demands.mean - a.jdr.resources.mean;
  f.push(`Job demands (${a.jdr.demands.mean}/5) ${bal > 0.05 ? "outweigh" : bal < -0.05 ? "are lower than" : "match"} job resources (${a.jdr.resources.mean}/5); ${a.jdr.pctDrainsOutweigh}% of staff have demands clearly above resources.`);
  f.push(`Biggest drain: "${a.jdr.demandItems[0].label}" (mean ${a.jdr.demandItems[0].mean}/5). Weakest resource: "${a.jdr.resourceItems[0].label}" (mean ${a.jdr.resourceItems[0].mean}/5).`);

  const sig = a.associations
    .filter((x) => x.vs.burnoutTotal.p != null && x.vs.burnoutTotal.p < 0.05 && !["Index", "Coping"].includes(x.group))
    .sort((x, y) => Math.abs(y.vs.burnoutTotal.rho) - Math.abs(x.vs.burnoutTotal.rho))
    .slice(0, 3);
  if (sig.length) f.push("Factors most strongly linked with overall burnout: " + sig.map((s) => `${s.label.replace(/\.$/, "")} (ρ = ${s.vs.burnoutTotal.rho}, ${strength(s.vs.burnoutTotal.rho)})`).join("; ") + ".");
  else f.push("No individual workplace factor reached statistical significance (p < 0.05) with overall burnout in this sample — interpret with caution at small n.");

  const wl = a.wellbeingLink.burnoutTotal;
  if (wl.rho != null) f.push(`Burnout and well-being are ${wl.rho < 0 ? "inversely" : "positively"} related (ρ = ${wl.rho}, ${strength(wl.rho)}${wl.p != null ? `, p = ${wl.p < 0.001 ? "<0.001" : wl.p}` : ""}).`);

  const top = a.strategies.slice(0, 3);
  f.push("Staff rated these prevention strategies most helpful: " + top.map((s) => `${s.label} (${s.pctHelpful}% rated it very/extremely helpful)`).join("; ") + ".");
  f.push("Cross-sectional data show association, not cause (proposal §1.9). Levels are indicative bands (equal thirds of the 0–4 scale), not clinical diagnoses.");
  return f;
}

export { OUTCOMES, LEVEL_BANDS, SCALES, ALL_ITEMS };
