import {
  SECTIONS, ALL_ITEMS, ITEM_BY_ID, SCALES, PROFILE, DIMENSIONS, LEVEL_BANDS, ELIGIBLE_CADRES, itemIds, MAX_SUGGESTION, SUPPORT_RESOURCES,
} from "./instrument.js";

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export const levelOf = (score04) => (score04 >= LEVEL_BANDS.highFrom ? "high" : score04 >= LEVEL_BANDS.moderateFrom ? "moderate" : "low");

/** Which item groups are collected in each mode. */
const modeSections = (mode) => SECTIONS.filter((s) => s.modes.includes(mode));

/**
 * Validates and cleans a submission. Unknown keys are dropped, every required
 * item must be an in-range integer. Returns { ok, errors, answers, profile, strategies, suggestion }.
 */
export function validateSubmission(input, mode) {
  const errors = [];
  const raw = input?.answers && typeof input.answers === "object" ? input.answers : {};
  const answers = {};
  for (const section of modeSections(mode)) {
    for (const it of section.items) {
      const scale = SCALES[it.scale || section.scale];
      const v = raw[it.id];
      if (!Number.isInteger(v) || v < scale.min || v > scale.max) errors.push(`Please answer: "${it.text}"`);
      else answers[it.id] = v;
    }
  }

  let profile = {};
  if (mode === "research") {
    const p = input?.profile || {};
    for (const field of PROFILE) {
      if (!field.options.some((o) => o.value === p[field.id])) errors.push(`Please choose: ${field.label}`);
      else profile[field.id] = p[field.id];
    }
    if (profile.cadre && !ELIGIBLE_CADRES.includes(profile.cadre)) errors.push("This study is for doctors, clinical officers, emergency nurses and paramedics/EMTs.");
  }

  const strategyIds = itemIds("st");
  const strategies = Object.fromEntries(strategyIds.filter((id) => id in answers).map((id) => [id, answers[id]]));
  for (const id of strategyIds) delete answers[id]; // strategies are stored separately

  const suggestion = mode === "research" ? String(input?.suggestion || "").replace(/\s+/g, " ").trim().slice(0, MAX_SUGGESTION) : "";
  return { ok: errors.length === 0, errors: errors.slice(0, 5), answers, profile, strategies, suggestion };
}

/** Scores a cleaned answer set. Pure function — also used by the unit tests. */
export function scoreAnswers(a) {
  const dim = (ids, reverse = false) => {
    const m = mean(ids.map((id) => a[id]));
    return reverse ? 4 - m : m;
  };
  const exhaustion = dim(DIMENSIONS.exhaustion.items);
  const mentalDistance = dim(DIMENSIONS.mentalDistance.items);
  const efficacyMean = dim(DIMENSIONS.efficacy.items);
  const lowEfficacy = 4 - efficacyMean; // reverse-scored so that higher = worse on all three
  const total = mean([exhaustion, mentalDistance, lowEfficacy]);

  const who5Raw = itemIds("wb").reduce((s, id) => s + a[id], 0);
  const who5 = who5Raw * 4; // 0–100

  const demands = mean(itemIds("jd").map((id) => a[id]));
  const resources = mean(itemIds("jr").map((id) => a[id]));
  const balance = demands - resources;

  const copingActive = mean(ALL_ITEMS.filter((i) => i.style === "active").map((i) => a[i.id]));
  const copingAvoidant = mean(ALL_ITEMS.filter((i) => i.style === "avoidant").map((i) => a[i.id]));

  const result = {
    burnout: {
      exhaustion: round(exhaustion),
      mentalDistance: round(mentalDistance),
      efficacy: round(efficacyMean),
      lowEfficacy: round(lowEfficacy),
      total: round(total),
      levels: { exhaustion: levelOf(exhaustion), mentalDistance: levelOf(mentalDistance), lowEfficacy: levelOf(lowEfficacy), total: levelOf(total) },
    },
    wellbeing: { raw: who5Raw, score: who5, band: who5 <= 28 ? "very_low" : who5 < 50 ? "low" : "ok" },
    jdr: { demands: round(demands), resources: round(resources), balance: round(balance), verdict: balance > 0.5 ? "drains" : balance < -0.5 ? "refuels" : "balanced" },
    coping: { active: round(copingActive), avoidant: round(copingAvoidant) },
  };
  result.feedback = buildFeedback(result);
  result.resources = SUPPORT_RESOURCES;
  return result;
}

/** Plain-language, non-diagnostic feedback shown to the participant. */
export function buildFeedback(r) {
  const out = [];
  const L = r.burnout.levels;
  const add = (tone, title, text) => out.push({ tone, title, text });

  if (L.total === "low" && r.wellbeing.band === "ok") add("good", "You're coping well right now", "Your answers show low burnout and good well-being. Keep protecting your sleep, breaks and the people who support you.");

  if (L.exhaustion !== "low")
    add(L.exhaustion === "high" ? "alert" : "warn", "Exhaustion", "Your energy is being used up faster than it is restored. Protect sleep between shifts, take your breaks even on busy days, and raise rota problems with your supervisor — roster design is one of the most effective fixes.");
  if (L.mentalDistance !== "low")
    add(L.mentalDistance === "high" ? "alert" : "warn", "Mental distance", "Feeling detached or numb is a common way the mind protects itself after repeated distress. Debrief with a trusted colleague after hard cases and reconnect with what drew you to emergency care.");
  if (L.lowEfficacy !== "low")
    add(L.lowEfficacy === "high" ? "alert" : "warn", "Professional efficacy", "Doubting your effectiveness often reflects overload rather than lack of skill. Ask for a mentor or a case review, and note the patients you helped each week.");

  if (r.wellbeing.band === "very_low")
    add("alert", "Your well-being score is very low", "A WHO-5 score this low is a signal to talk to a doctor or counsellor soon. This is a screening tool, not a diagnosis — but you deserve support. See the contacts below.");
  else if (r.wellbeing.band === "low")
    add("warn", "Your well-being score is lowered", "Scores under 50 suggest your well-being has been reduced lately. Consider speaking with someone you trust or a counsellor.");

  if (r.coping.avoidant > r.coping.active)
    add("warn", "Coping style", "You use avoiding strategies more than active ones. Small steps help: talk to one person, move your body, and keep one protected rest habit.");

  if (r.jdr.verdict === "drains")
    add("info", "It's not just you", "The demands of your job currently outweigh the resources you have. Burnout is mainly a workplace-system problem, not a personal weakness — your answers help show where the hospital can change.");
  else if (r.jdr.verdict === "refuels")
    add("good", "Your resources are protecting you", "Support, teamwork and equipment are outweighing job demands. These are worth protecting.");

  if (!out.length) add("info", "Your results", "Your answers sit in the middle range. Keep an eye on sleep, breaks and support.");
  return out;
}

/** Flat row for the survey_responses table. */
export function toRow(scored, profile) {
  return {
    cadre: profile.cadre, ageBand: profile.ageBand, experienceBand: profile.experienceBand, hoursBand: profile.hoursBand, nightsBand: profile.nightsBand,
    exhaustion: scored.burnout.exhaustion, mentalDistance: scored.burnout.mentalDistance, lowEfficacy: scored.burnout.lowEfficacy, burnoutTotal: scored.burnout.total,
    who5: scored.wellbeing.score, demands: scored.jdr.demands, resources: scored.jdr.resources,
    copingActive: scored.coping.active, copingAvoidant: scored.coping.avoidant,
  };
}

export { ITEM_BY_ID };
