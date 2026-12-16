// Gemini is called server-side so the API key never reaches the browser
// (the old /api/ai/getkey endpoint handed the key to every logged-in user).

// gemini-2.0-* was shut down (Jun 2026); 2.5-flash is deprecated. Newest first, older as fallback.
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash"];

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
      let d;
      for (const attempt of [0, 1, 2]) { // 0 = fast (low thinking), 1 = no thinking cfg, 2 = no sampling params
        const withSampling = attempt < 2;
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            generationConfig: { ...(withSampling ? { temperature } : {}), ...(attempt === 0 ? { thinkingConfig: { thinkingLevel: "low" } } : {}), maxOutputTokens, ...(json ? { responseMimeType: "application/json" } : {}) },
          }),
        });
        d = await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
        // newer models may reject thinking/sampling params: retry without them
        if (d.error && attempt < 2 && r.status === 400) continue;
        break;
      }
      if (d.error) {
        lastError = `${model}: ${d.error.message || "error"}`;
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
