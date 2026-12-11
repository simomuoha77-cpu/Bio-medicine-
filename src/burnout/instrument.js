/**
 * Burnout & Wellbeing instrument — single source of truth.
 * Imported by the Worker (validation + scoring) and served to the browser via
 * GET /api/burnout/instrument, so the form and the scoring can never drift apart.
 *
 * Built from the research proposal "Burnout among Emergency Medical Personnel
 * at Kajiado County Hospital" (conceptual framework §1.10, JD-R model §2.8):
 *
 *   Independent variables  → workplace factors (shifts, staffing, workload, tools,
 *                            death, trauma) + individual factors (age, experience, coping)
 *   Dependent variables    → exhaustion, mental distance, low professional efficacy
 *   Associated outcome     → mental well-being
 *   Prevention strategies  → therapy, teamwork, schedules (+ organisational/individual)
 *
 * IMPORTANT — about the burnout items
 *   The Maslach Burnout Inventory (MBI) is a licensed, copyrighted instrument and its
 *   items are NOT reproduced here. The 18 burnout items below are original statements
 *   written for the same three dimensions named in the proposal. They have NOT yet been
 *   psychometrically validated: use the pilot dataset (Cronbach's α is reported in the
 *   admin analytics) and, if your supervisor requires comparability with published MBI
 *   results, replace this block with the licensed MBI-HSS.
 *   Well-being uses the WHO-5 Well-Being Index (free to use, WHO / Psychiatric Research
 *   Unit, Hillerød), scored 0–100.
 */

export const INSTRUMENT_VERSION = "1.0.0";

export const SCALES = {
  frequency: { min: 0, max: 4, labels: ["Never", "Rarely", "Sometimes", "Often", "Always"] },
  agree: { min: 1, max: 5, labels: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"] },
  exposure: { min: 1, max: 5, labels: ["Never", "Rarely", "Sometimes", "Often", "Very often"] },
  who5: {
    min: 0,
    max: 5,
    labels: ["At no time", "Some of the time", "Less than half the time", "More than half the time", "Most of the time", "All of the time"],
  },
  helpful: { min: 1, max: 5, labels: ["Not helpful", "Slightly helpful", "Moderately helpful", "Very helpful", "Extremely helpful"] },
};

// ───────────── Eligibility (proposal §3.3; §3.4–3.5 are blank in the draft, so these are the defaults) ─────────
export const ELIGIBLE_CADRES = ["doctor", "clinical_officer", "nurse", "paramedic"];

// ───────────── Profile: individual factors & work pattern ─────────
const opt = (value, label) => ({ value, label });
export const PROFILE = [
  {
    id: "cadre",
    label: "Your cadre",
    options: [
      opt("doctor", "Doctor / Medical officer"),
      opt("clinical_officer", "Clinical officer"),
      opt("nurse", "Emergency nurse"),
      opt("paramedic", "Paramedic / EMT"),
      opt("other", "Other"),
    ],
  },
  { id: "ageBand", label: "Your age", options: ["Under 25", "25–29", "30–34", "35–39", "40–49", "50 or older"].map((l) => opt(l, l)) },
  { id: "experienceBand", label: "Years working as a health professional", options: ["Less than 1 year", "1–4 years", "5–9 years", "10 years or more"].map((l) => opt(l, l)) },
  { id: "hoursBand", label: "Average hours you work per week", options: ["Under 40", "40–48", "49–60", "More than 60"].map((l) => opt(l, l)) },
  { id: "nightsBand", label: "Night shifts you work per month", options: ["None", "1–4", "5–8", "9–12", "More than 12"].map((l) => opt(l, l)) },
];

const item = (id, text, extra = {}) => ({ id, text, ...extra });

// ───────────── Sections ─────────────
export const SECTIONS = [
  {
    id: "demands",
    title: "Job demands — what drains your energy",
    intro: "Think about your work in the Emergency Department over the last 3 months.",
    scale: "agree",
    modes: ["research", "selfcheck"],
    items: [
      item("jd1", "The number of patients I am expected to manage is more than I can handle well."),
      item("jd2", "I often have to make urgent clinical decisions with very little time."),
      item("jd3", "My shift pattern (nights, weekends, long hours) leaves me too little time to sleep and recover."),
      item("jd4", "In the last 3 months, how often have you been present when a patient died?", { scale: "exposure" }),
      item("jd5", "How often are you exposed to severe injuries or distressing scenes (e.g. road crashes, violence, child trauma)?", { scale: "exposure" }),
      item("jd6", "My work places heavy emotional demands on me (distressed patients and families)."),
      item("jd7", "I carry heavy responsibility for critically ill patients."),
    ],
  },
  {
    id: "resources",
    title: "Job resources — what gives you energy back",
    intro: "How far do you agree with each statement about your ED?",
    scale: "agree",
    modes: ["research", "selfcheck"],
    items: [
      item("jr1", "There are enough staff on duty during most of my shifts."),
      item("jr2", "My supervisor supports me and gives me clear information."),
      item("jr3", "My colleagues and I work well together as a team."),
      item("jr4", "Communication between staff and management is clear and respectful."),
      item("jr5", "I usually have the equipment and supplies I need to treat patients properly."),
      item("jr6", "I have enough say in how I do my clinical work."),
      item("jr7", "Hospital management recognises and looks after the wellbeing of ED staff."),
    ],
  },
  {
    id: "exhaustion",
    title: "How you feel about your work (1 of 3): Energy",
    intro: "How often do you feel this way about your work? Choose the answer that fits the last month.",
    scale: "frequency",
    modes: ["research", "selfcheck"],
    items: [
      item("ex1", "I feel physically drained at the end of a shift."),
      item("ex2", "I feel emotionally worn out by my work."),
      item("ex3", "After work I have so little energy that I struggle to do things at home."),
      item("ex4", "Even after a day off I do not feel rested."),
      item("ex5", "I feel tired before a shift has even started."),
      item("ex6", "By the end of the week I feel I have nothing left to give."),
    ],
  },
  {
    id: "distance",
    title: "How you feel about your work (2 of 3): Connection",
    intro: "How often do you feel this way?",
    scale: "frequency",
    modes: ["research", "selfcheck"],
    items: [
      item("md1", "I feel emotionally detached from my patients and their families."),
      item("md2", "I catch myself treating patients as cases rather than as people."),
      item("md3", "I have become more cynical about whether my work makes a difference."),
      item("md4", "I find it hard to feel enthusiasm for my work."),
      item("md5", "I want to keep my distance from colleagues and from work in general."),
      item("md6", "I feel numb when I see patients suffering."),
    ],
  },
  {
    id: "efficacy",
    title: "How you feel about your work (3 of 3): Effectiveness",
    intro: "How often do you feel this way?",
    scale: "frequency",
    modes: ["research", "selfcheck"],
    items: [
      item("pe1", "I deal effectively with my patients' clinical problems.", { reverse: true }),
      item("pe2", "I feel confident making good decisions under pressure.", { reverse: true }),
      item("pe3", "I feel I make a positive difference to patients' lives.", { reverse: true }),
      item("pe4", "I feel I accomplish worthwhile things in this job.", { reverse: true }),
      item("pe5", "I handle the emotional side of my work calmly.", { reverse: true }),
      item("pe6", "I feel competent and effective when working in the ED.", { reverse: true }),
    ],
  },
  {
    id: "wellbeing",
    title: "Your well-being — WHO-5 Well-Being Index",
    intro: "For each statement, choose the answer closest to how you have been feeling over the last two weeks.",
    scale: "who5",
    modes: ["research", "selfcheck"],
    items: [
      item("wb1", "I have felt cheerful and in good spirits."),
      item("wb2", "I have felt calm and relaxed."),
      item("wb3", "I have felt active and vigorous."),
      item("wb4", "I woke up feeling fresh and rested."),
      item("wb5", "My daily life has been filled with things that interest me."),
    ],
  },
  {
    id: "coping",
    title: "How you cope with stress",
    intro: "When work is stressful, how often do you do the following?",
    scale: "frequency",
    modes: ["research", "selfcheck"],
    items: [
      item("ca1", "I talk to colleagues, friends or family about work stress.", { style: "active" }),
      item("ca2", "I exercise or do physical activity to unwind.", { style: "active" }),
      item("ca3", "I make sure I get enough sleep and rest between shifts.", { style: "active" }),
      item("ca4", "I spend time on hobbies, faith or family to recover after hard shifts.", { style: "active" }),
      item("ca5", "I seek counselling or professional support when I need it.", { style: "active" }),
      item("cv1", "I try to ignore or push away the stress rather than deal with it.", { style: "avoidant" }),
      item("cv2", "I keep my feelings to myself.", { style: "avoidant" }),
      item("cv3", "I use alcohol, tobacco, miraa or other substances to cope.", { style: "avoidant" }),
      item("cv4", "I withdraw from other people after a difficult shift.", { style: "avoidant" }),
      item("cv5", "I take on extra work or shifts so that I don't have to think about things.", { style: "avoidant" }),
    ],
  },
  {
    id: "strategies",
    title: "What would help? — prevention strategies",
    intro: "How helpful would each of these be in reducing burnout among ED staff at your hospital?",
    scale: "helpful",
    modes: ["research"],
    items: [
      item("st1", "Free counselling or therapy for ED staff"),
      item("st2", "Better teamwork and peer support in the ED"),
      item("st3", "Fairer shift schedules with enough rest between shifts"),
      item("st4", "More staff on duty, especially during busy periods"),
      item("st5", "Proper equipment and supplies in the ED"),
      item("st6", "Supportive, communicative supervisors (leadership training)"),
      item("st7", "Debriefing and counselling after traumatic events or patient deaths"),
      item("st8", "Stress-management and resilience training"),
      item("st9", "An official staff wellness programme"),
      item("st10", "A rest area and protected breaks during shifts"),
    ],
  },
];

// ───────────── Derived lookups ─────────────
export const ALL_ITEMS = SECTIONS.flatMap((s) => s.items.map((i) => ({ ...i, section: s.id, scale: i.scale || s.scale })));
export const ITEM_BY_ID = Object.fromEntries(ALL_ITEMS.map((i) => [i.id, i]));
export const itemIds = (prefix) => ALL_ITEMS.filter((i) => i.id.startsWith(prefix)).map((i) => i.id);

export const DIMENSIONS = {
  exhaustion: { label: "Exhaustion", items: itemIds("ex") },
  mentalDistance: { label: "Mental distance", items: itemIds("md") },
  efficacy: { label: "Professional efficacy", items: itemIds("pe") },
};

export const LEVEL_BANDS = { moderateFrom: 4 / 3, highFrom: 8 / 3 }; // equal thirds of the 0–4 range
export const MIN_CELL = 5; // groups smaller than this are never reported (confidentiality)
export const MAX_SUGGESTION = 600;

/** Ordinal codes used in correlations (index within the option list). */
export const ordinal = (profileId, value) => PROFILE.find((p) => p.id === profileId)?.options.findIndex((o) => o.value === value) ?? -1;

export const SUPPORT_RESOURCES = [
  { name: "Kenya Red Cross counselling line", contact: "1199 (toll-free)", note: "Emotional and psychosocial support" },
  { name: "Befrienders Kenya", contact: "0722 178 177", note: "Free, confidential emotional support (Mon–Fri, 9am–5pm)" },
  { name: "Emergency", contact: "999 or 112", note: "If you or someone else is in immediate danger" },
  { name: "Your hospital", contact: "", note: "Ask your supervisor or HR about staff counselling and the employee assistance options available to you" },
];

/** What the browser needs to render the form (no answers, no scoring secrets). */
export function publicInstrument() {
  return {
    version: INSTRUMENT_VERSION,
    scales: SCALES,
    profile: PROFILE,
    eligibleCadres: ELIGIBLE_CADRES,
    sections: SECTIONS.map((s) => ({
      id: s.id,
      title: s.title,
      intro: s.intro,
      scale: s.scale,
      modes: s.modes,
      items: s.items.map((i) => ({ id: i.id, text: i.text, scale: i.scale || s.scale })),
    })),
    maxSuggestion: MAX_SUGGESTION,
    resources: SUPPORT_RESOURCES,
  };
}
