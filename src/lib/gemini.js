// Gemini is called server-side so the API key never reaches the browser
// (the old /api/ai/getkey endpoint handed the key to every logged-in user).

const DEFAULT_MODELS = ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.0-flash-lite"];

export async function getGeminiKey(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'gemini_api_key'").first();
    if (row?.value) return row.value;
  } catch {
    /* fall through to env */
  }
  return env.GEMINI_API_KEY || "";
}

/**
 * @param {object} env
 * @param {{system:string, contents:Array, temperature?:number, maxOutputTokens?:number}} opts
 * @returns {Promise<string>} answer text; throws Error when every model fails
 */
export async function askGemini(env, { system, contents, temperature = 0.7, maxOutputTokens = 2000, json = false }) {
  const key = await getGeminiKey(env);
  if (!key) throw new Error("AI is not configured");
  const models = (env.GEMINI_MODELS ? env.GEMINI_MODELS.split(",").map((m) => m.trim()).filter(Boolean) : DEFAULT_MODELS);
  let lastError = "AI unavailable";
  for (const model of models) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { temperature, maxOutputTokens, ...(json ? { responseMimeType: "application/json" } : {}) },
        }),
      });
      const d = await r.json();
      if (d.error) {
        lastError = d.error.message || lastError;
        continue;
      }
      const text = d.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join("");
      if (text) return text;
      lastError = "Empty response";
    } catch (e) {
      lastError = e.message;
    }
  }
  throw new Error(lastError);
}
