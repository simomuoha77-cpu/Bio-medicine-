/**
 * The 31-section research outline and 7 milestones used by MASTER RESEARCH HUB.
 * Order matters: "next section" is the first incomplete section in this order.
 * (Student Profile + Research Topic + 3 preliminary pages = 5 done → next is Acknowledgement.)
 */
export const MILESTONES = [
  { id: "profile", label: "Student Profile" },
  { id: "topic", label: "Research Topic" },
  { id: "ch1", label: "Chapter One" },
  { id: "ch2", label: "Chapter Two" },
  { id: "ch3", label: "Chapter Three" },
  { id: "refs", label: "References" },
  { id: "final", label: "Final Review" },
];

const S = (id, stage, milestone, title, guide, kind = "text", num = "") => ({ id, stage, milestone, title, guide, kind, num });

export const SECTIONS = [
  S("profile", "Getting started", "profile", "Student Profile", "Who you are and what you are studying, so the AI can match your programme, level and institution.", "profile"),
  S("topic", "Getting started", "topic", "Research Topic", "The title and focus of your study. A good topic is specific, researchable in your time and setting, and worth answering.", "topic"),

  S("title_page", "Preliminary", null, "Title Page", "Full title, your name and registration number, the award you are working towards, your institution and the submission month and year. Follow your institution's template."),
  S("declaration", "Preliminary", null, "Declaration", "A signed statement that the work is your own and has not been submitted elsewhere, plus the supervisor's approval statement if your institution requires it."),
  S("dedication", "Preliminary", null, "Dedication", "One or two short lines dedicating the work to the people who matter to you. Optional, personal and brief."),
  S("acknowledgement", "Preliminary", null, "Acknowledgement", "Thank the people and institutions that helped: your supervisor, lecturers, the facility and participants, family and funders. Keep it sincere and about one page."),
  S("abstract", "Preliminary", null, "Abstract", "A one-page summary: background, problem, objectives, methods, expected or actual results and conclusion. Usually written last, 200-300 words."),
  S("toc", "Preliminary", null, "Table of Contents", "A list of chapters, headings and page numbers. Generate it from your heading styles in Word once the document is complete."),
  S("list_tables", "Preliminary", null, "List of Tables", "Each table's number, title and page. Skip if you have no tables."),
  S("list_figures", "Preliminary", null, "List of Figures", "Each figure's number, title and page. Skip if you have no figures."),
  S("abbreviations", "Preliminary", null, "List of Abbreviations", "Every abbreviation used in the document, in alphabetical order, with its full meaning."),

  S("ch1_intro", "Chapter One", "ch1", "Introduction", "Orient the reader: the topic, why it matters and how the chapter is organised.", "text", "1.1"),
  S("ch1_background", "Chapter One", "ch1", "Background of the Study", "Move from the global picture to the regional and local setting, ending at your specific problem. Support each point with evidence you can cite.", "text", "1.2"),
  S("ch1_problem", "Chapter One", "ch1", "Statement of the Problem", "What exactly is wrong or unknown, who is affected, what evidence shows it, and what gap your study fills. Usually one to three paragraphs.", "text", "1.3"),
  S("ch1_objectives", "Chapter One", "ch1", "Research Objectives", "One broad objective plus specific, measurable objectives (use verbs such as determine, assess, describe, compare). Each must be answerable by your data.", "text", "1.4"),
  S("ch1_questions", "Chapter One", "ch1", "Research Questions", "One question for each specific objective, worded so your data can answer it. Add hypotheses only if your design tests them.", "text", "1.5"),
  S("ch1_significance", "Chapter One", "ch1", "Significance of the Study", "Who benefits and how: patients, practitioners, the institution, policy makers, future researchers.", "text", "1.6"),
  S("ch1_scope", "Chapter One", "ch1", "Scope and Delimitations", "The boundaries of the study (population, place, time, variables) and what you deliberately left out. Add limitations if your institution wants them here.", "text", "1.7"),

  S("ch2_intro", "Chapter Two", "ch2", "Introduction to the Literature Review", "What this chapter covers and how the literature was searched and organised.", "text", "2.1"),
  S("ch2_theory", "Chapter Two", "ch2", "Theoretical Framework", "The theory or model that guides your study, who proposed it, its key ideas and why it fits your problem.", "text", "2.2"),
  S("ch2_empirical", "Chapter Two", "ch2", "Empirical Review", "What earlier studies found, organised by objective or theme, from global to local. Compare and critique; do not only list.", "text", "2.3"),
  S("ch2_framework", "Chapter Two", "ch2", "Conceptual Framework and Research Gap", "A diagram or description of your variables and how they relate, followed by the gap in the literature your study addresses.", "text", "2.4"),

  S("ch3_design", "Chapter Three", "ch3", "Research Design", "The overall approach (for example descriptive cross-sectional) and why it suits your objectives.", "text", "3.1"),
  S("ch3_area", "Chapter Three", "ch3", "Study Area", "Where the study takes place and the features of that setting that matter to the study.", "text", "3.2"),
  S("ch3_population", "Chapter Three", "ch3", "Target Population", "Who you want to learn about, with inclusion and exclusion criteria.", "text", "3.3"),
  S("ch3_sampling", "Chapter Three", "ch3", "Sampling and Sample Size", "How participants are chosen and how many, with the formula or reasoning and the numbers shown.", "text", "3.4"),
  S("ch3_tools", "Chapter Three", "ch3", "Data Collection Tools", "The instruments (questionnaire, checklist, interview guide), their sources, validity and reliability, and any pilot testing.", "text", "3.5"),
  S("ch3_analysis", "Chapter Three", "ch3", "Data Analysis", "How data are cleaned, coded and analysed, the software used and the tests that match each objective.", "text", "3.6"),
  S("ch3_ethics", "Chapter Three", "ch3", "Ethical Considerations", "Approvals needed, informed consent, voluntariness, confidentiality and anonymity, and how data are stored.", "text", "3.7"),

  S("references", "Finishing", "refs", "References", "Every source you cited, in the one style your institution requires (APA, Harvard, Vancouver). Check each in-text citation appears here.", "text"),
  S("final_review", "Finishing", "final", "Final Review", "A last check of completeness, consistency between objectives, methods and conclusions, and formatting before submission.", "final"),
];

export const SECTION_BY_ID = Object.fromEntries(SECTIONS.map((s) => [s.id, s]));
export const TEXT_SECTION_IDS = SECTIONS.filter((s) => s.kind === "text").map((s) => s.id);
export const STAGES = [...new Set(SECTIONS.map((s) => s.stage))];

export const PROFILE_FIELDS = [
  { id: "fullName", label: "Full name", required: true },
  { id: "programme", label: "Programme / course", required: true },
  { id: "department", label: "Department", required: false },
  { id: "level", label: "Level of study", required: true, options: ["Certificate", "Diploma", "Higher Diploma", "Bachelor's degree", "Master's degree", "PhD"] },
  { id: "institution", label: "Institution", required: true },
  { id: "researchArea", label: "Research area or interest", required: true },
  { id: "regNo", label: "Registration number", required: false },
  { id: "supervisor", label: "Supervisor", required: false },
];

const words = (t) => (String(t || "").trim().match(/\S+/g) || []).length;
export const wordCount = words;

/** Profile is complete when every required field is filled. */
export const profileComplete = (p) => PROFILE_FIELDS.filter((f) => f.required).every((f) => String(p?.[f.id] || "").trim().length > 1);
export const topicComplete = (t) => !!(t && String(t.title || "").trim().length > 8 && t.confirmed);

/** Status of one section id for a project. */
export function sectionStatus(project, sectionRows, id) {
  if (id === "profile") return profileComplete(project.profile) ? "complete" : Object.keys(project.profile || {}).length ? "draft" : "empty";
  if (id === "topic") return topicComplete(project.topic) ? "complete" : String(project.topic?.title || "").trim() ? "draft" : "empty";
  return sectionRows[id]?.status || "empty";
}

/**
 * @param project {profile, topic}
 * @param sectionRows map sectionId -> {status}
 * @returns progress summary used by the status card
 */
export function computeProgress(project, sectionRows) {
  const statuses = Object.fromEntries(SECTIONS.map((s) => [s.id, sectionStatus(project, sectionRows, s.id)]));
  const done = SECTIONS.filter((s) => statuses[s.id] === "complete").length;
  const milestones = MILESTONES.map((m) => {
    const ids = SECTIONS.filter((s) => s.milestone === m.id).map((s) => s.id);
    return { ...m, done: ids.every((id) => statuses[id] === "complete") };
  });
  const next = SECTIONS.find((s) => statuses[s.id] !== "complete") || null;
  return {
    statuses,
    sectionsDone: done,
    sectionsTotal: SECTIONS.length,
    percent: Math.round((milestones.filter((m) => m.done).length / MILESTONES.length) * 100),   // the ring shows milestone progress (2 of 7 = 29%)
    sectionPercent: Math.round((done / SECTIONS.length) * 100),
    milestones,
    milestonesDone: milestones.filter((m) => m.done).length,
    milestonesTotal: MILESTONES.length,
    stage: next ? next.stage : "Complete",
    nextSectionId: next ? next.id : null,
  };
}

/** Publishable outline (no server-only data). */
export const publicOutline = () => ({ milestones: MILESTONES, stages: STAGES, sections: SECTIONS, profileFields: PROFILE_FIELDS });
