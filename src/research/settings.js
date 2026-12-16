/** AI personalisation, preferences, reminders and appearance, with validation. */
export const OPTIONS = {
  responseStyle: ["Academic", "Friendly Academic", "Tutor", "Simple", "Technical"],
  responseLength: ["Short", "Medium", "Detailed"],
  explanationLevel: ["Basic", "Intermediate", "Advanced"],
  interaction: ["Answer Directly", "Explain & Guide", "Ask Questions First"],
  languageStyle: ["Simple Academic English", "Standard Academic English", "Technical English"],
  textSize: ["Small", "Medium", "Large"],
  theme: ["Light", "Dark"],
};

export const DEFAULTS = {
  responseStyle: "Tutor", responseLength: "Medium", explanationLevel: "Intermediate", interaction: "Explain & Guide",
  languageStyle: "Standard Academic English", customInstructions: "",
  notifications: true, autoSave: true, emailReminders: true, showDeadline: true,
  textSize: "Medium", theme: "Light", reduceMotion: false,
};

const BOOL = ["notifications", "autoSave", "emailReminders", "showDeadline", "reduceMotion"];

/** Keeps only known keys with allowed values; anything else falls back to the default. */
export function sanitizeSettings(input, base = DEFAULTS) {
  const out = { ...DEFAULTS, ...base };
  const src = input && typeof input === "object" ? input : {};
  for (const [k, opts] of Object.entries(OPTIONS)) if (k in src && opts.includes(src[k])) out[k] = src[k];
  for (const k of BOOL) if (k in src) out[k] = src[k] === true;
  if ("customInstructions" in src) out.customInstructions = String(src.customInstructions || "").replace(/\s+/g, " ").trim().slice(0, 600);
  return out;
}
