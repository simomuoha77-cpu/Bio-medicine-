import { COACH_SYSTEM, CRISIS_RE, CRISIS_REPLY, KNOWLEDGE } from "./knowledge.js";
import { askGemini } from "../lib/gemini.js";

export const isCrisis = (text) => CRISIS_RE.test(String(text || ""));
export { CRISIS_REPLY };

const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : null);

/** Only numbers from a trusted, server-scored result ever reach the prompt (no free text → no prompt injection). */
export function describeScores(r) {
  if (!r) return "";
  const B = r.burnout, W = r.wellbeing, J = r.jdr, C = r.coping;
  return `The person's latest private self-check (indicative, not a diagnosis; scale notes in brackets):
- Exhaustion ${B.exhaustion}/4 (${B.levels.exhaustion}); Mental distance ${B.mentalDistance}/4 (${B.levels.mentalDistance}); Low professional efficacy ${B.lowEfficacy}/4 (${B.levels.lowEfficacy}); Overall burnout ${B.total}/4 (${B.levels.total}).
- Well-being (WHO-5) ${W.score}/100 (${W.band}; below 50 = low).
- Job demands ${J.demands}/5 vs job resources ${J.resources}/5 -> ${J.verdict}.
- Coping: active ${C.active}/4, avoiding ${C.avoidant}/4.`;
}

export async function coachReply(env, { message, history = [], result = null }) {
  const system = COACH_SYSTEM + (result ? `\n\nCONTEXT\n${describeScores(result)}` : "");
  const contents = [];
  for (const t of history.slice(-8)) {
    if (t && (t.role === "user" || t.role === "model") && typeof t.text === "string")
      contents.push({ role: t.role, parts: [{ text: t.text.slice(0, 1500) }] });
  }
  contents.push({ role: "user", parts: [{ text: String(message).slice(0, 1500) }] });
  return askGemini(env, { system, contents, temperature: 0.6, maxOutputTokens: 900 });
}

export async function planReply(env, result) {
  const system = `${COACH_SYSTEM}

TASK: Write a personal 7-day wellbeing plan for this person, based only on their scores. Format exactly:
## Where you are now
(2-3 sentences, kind and honest, non-diagnostic; name the drains vs refuels balance)
## This week - small steps
(7 bullets, one per day "Day 1 ...", each a concrete 5-15 minute action matched to their weakest areas: rest, leaning on others, stress management)
## What to ask your hospital for
(3 bullets of workplace changes linked to the biggest drains: staffing/rota, equipment, supervisor support, debriefing, counselling)
## When to get extra support
(2 sentences: when to talk to a counsellor/doctor; mention hospital counselling, Kenya Red Cross 1199)
Keep it under 330 words. No diagnosis. No medication.

CONTEXT
${describeScores(result)}`;
  return askGemini(env, { system, contents: [{ role: "user", parts: [{ text: "Please write my plan." }] }], temperature: 0.5, maxOutputTokens: 1100 });
}

// ───────────── researcher assistant ─────────────
export const REPORT_SECTIONS = {
  results: "RESULTS chapter text: describe the sample, burnout levels per dimension, prevalence, well-being, drains vs refuels, and the associations that reached p < 0.05. Use past tense, academic but plain style, and refer to the tables as 'Table 1', 'Table 2' etc. by name.",
  discussion: "DISCUSSION chapter text: interpret the findings through the Job Demands-Resources model against research objectives 1-3; note where results agree or differ from the expectations in the proposal; discuss limitations (cross-sectional, self-report, single hospital, small sample, indicative bands, unvalidated items).",
  recommendations: "RECOMMENDATIONS / ROADMAP FOR HOSPITAL MANAGEMENT: 6-8 prioritised, specific actions (hiring and scheduling, resources and leadership, official programmes, debriefing) each tied to a specific number from the data; split into 'Quick wins (0-3 months)' and 'Longer term'.",
  policy_brief: "ONE-PAGE POLICY BRIEF for County Health Authorities: headline finding, 4 key numbers, 3-4 policy asks with costed-in-principle rationale (no invented costs), and caveats. Max 300 words.",
  abstract: "STRUCTURED ABSTRACT (Background, Methods, Results, Conclusion) of max 250 words.",
};

export function reportPrompt(analytics, section, facility) {
  // Aggregates only: already small-cell-suppressed. Free-text suggestions and raw rows are never sent.
  const { suggestions, ...safe } = analytics;
  return {
    system: `You are a research assistant helping a Diploma in Emergency Medical Technology student (Kenya Medical Training College) write up a descriptive cross-sectional study:
"Burnout among Emergency Medical Personnel at ${facility || "Kajiado County Referral Hospital"}".
Objectives: (1) workplace and individual factors associated with burnout; (2) effects of burnout on mental well-being; (3) strategies to prevent or reduce burnout and promote well-being.
Framework: Job Demands-Resources model (drains vs refuels). Dependent variables: exhaustion, mental distance, low professional efficacy; associated outcome: mental well-being (WHO-5).

RULES
- Use ONLY the numbers in the DATA block. Never invent, round differently, or infer figures that are not there. If something is missing, say it is not available.
- Cross-sectional data show association, not causation: write "associated with", never "caused".
- Burnout bands are indicative (equal thirds of a 0-4 scale), not clinical cut-offs; the 18 burnout items are not yet a validated instrument - say so under limitations.
- Report Spearman rho with p-values; call p < 0.05 "statistically significant" only when the data says so. Mention n.
- Write in clear, formal but simple English suited to a diploma project. Use headings and short paragraphs.
- Begin with one line: "DRAFT generated by AI from aggregated data - verify every figure against the Results page before use."

BACKGROUND KNOWLEDGE
${KNOWLEDGE}

TASK
${REPORT_SECTIONS[section]}`,
    user: `DATA (JSON, aggregated and confidentiality-protected):\n${JSON.stringify(safe)}`,
  };
}

export async function reportDraft(env, analytics, section, facility) {
  const { system, user } = reportPrompt(analytics, section, facility);
  return askGemini(env, { system, contents: [{ role: "user", parts: [{ text: user }] }], temperature: 0.3, maxOutputTokens: 2400 });
}
