/**
 * Server-side adapter for the currently configured OpenAI-compatible LLM.
 * Keep provider details and credentials out of API route handlers.
 */
function positiveTimeout(value) {
  if (value === undefined || value === "") return 45000;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 120000) {
    throw new Error("RO_LLM_TIMEOUT_MS must be between 1000 and 120000");
  }
  return parsed;
}

function authorizationValue(key) {
  const value = String(key || "").trim();
  if (/^apikey\s+/i.test(value) || /^Bearer\s+/i.test(value)) return value;
  if (/^[0-9a-fA-F-]{16,}$/.test(value) || (value.includes("-") && !value.startsWith("sk-"))) {
    return `apikey ${value}`;
  }
  return `Bearer ${value}`;
}

export function getLlmRuntimeConfig(env = process.env) {
  const apiKey = env.RO_LLM_API_KEY || env.RO_API_KEY || env.DEEPSEEK_API_KEY || env.OPENAI_API_KEY || "";
  let baseUrl = String(env.RO_LLM_BASE_URL || env.RO_BASE_URL || env.DEEPSEEK_BASE_URL || env.OPENAI_BASE_URL || "").replace(/\/+$/, "");
  const model = env.RO_LLM_MODEL || env.RO_MODEL || env.DEEPSEEK_MODEL || env.OPENAI_MODEL || "";
  if (!apiKey || !baseUrl || !model) throw new Error("llm_not_configured");

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("llm_base_url_invalid");
  }
  if (!["https:", "http:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error("llm_base_url_invalid");
  }
  if (!/\/v1$/i.test(baseUrl)) baseUrl += "/v1";

  return Object.freeze({
    apiKey: String(apiKey),
    baseUrl,
    model: String(model),
    timeoutMs: positiveTimeout(env.RO_LLM_TIMEOUT_MS)
  });
}

export async function createChatCompletion({
  messages,
  env = process.env,
  fetchImpl = globalThis.fetch,
  maxTokens = 700
}) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("llm_messages_required");
  }
  if (typeof fetchImpl !== "function") throw new Error("llm_fetch_unavailable");

  const config = getLlmRuntimeConfig(env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorizationValue(config.apiKey)
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.65,
        max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : 700,
        messages
      }),
      signal: controller.signal
    });
    if (!response?.ok) throw new Error("llm_upstream_error");

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("llm_invalid_response");
    }
    const content = payload?.choices?.[0]?.message?.content ?? payload?.choices?.[0]?.text;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("llm_empty_response");
    }
    return Object.freeze({ content: content.trim(), model: config.model });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("llm_timeout");
    if ([
      "llm_upstream_error", "llm_invalid_response", "llm_empty_response",
      "llm_not_configured", "llm_base_url_invalid", "llm_timeout"
    ].includes(error?.message)) throw error;
    throw new Error("llm_upstream_unavailable");
  } finally {
    clearTimeout(timer);
  }
}
