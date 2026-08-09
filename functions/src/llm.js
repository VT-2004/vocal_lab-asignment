const fetch = require("node-fetch");

const PROVIDER = (process.env.LLM_PROVIDER || "groq").toLowerCase();
const STUB_MODE = String(process.env.LLM_STUB_MODE || "false").toLowerCase() === "true";

/**
 * callLLM(prompt) -> { text, raw, stubbed }
 * Single entry point used by the llm_call step. Swap providers purely
 * via env vars — nothing else in the engine needs to change.
 */
async function callLLM(prompt) {
  if (STUB_MODE) {
    // Disclosed artificial delay + stubbed response, exactly as the
    // assignment allows when no real LLM key is available.
    await new Promise((r) => setTimeout(r, 1200));
    return {
      text: `[STUBBED RESPONSE] This is a placeholder LLM reply for prompt: "${prompt.slice(0, 120)}"`,
      raw: null,
      stubbed: true,
    };
  }

  if (PROVIDER === "groq") {
    return callOpenAICompatible({
      url: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
      prompt,
    });
  }

  if (PROVIDER === "openrouter") {
    return callOpenAICompatible({
      url: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: process.env.OPENROUTER_API_KEY,
      model: process.env.OPENROUTER_MODEL || "meta-llama/llama-3.1-8b-instruct:free",
      prompt,
    });
  }

  if (PROVIDER === "gemini") {
    const model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Gemini error: ${JSON.stringify(json)}`);
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return { text, raw: json, stubbed: false };
  }

  throw new Error(`Unknown LLM_PROVIDER: ${PROVIDER}`);
}

async function callOpenAICompatible({ url, apiKey, model, prompt }) {
  if (!apiKey) {
    throw new Error(
      `Missing API key for provider. Set LLM_STUB_MODE=true if you don't have one yet.`
    );
  }
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`LLM provider error: ${JSON.stringify(json)}`);
  const text = json.choices?.[0]?.message?.content ?? "";
  return { text, raw: json, stubbed: false };
}

module.exports = { callLLM };
