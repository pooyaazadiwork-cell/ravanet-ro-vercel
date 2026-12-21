import test from "node:test";
import assert from "node:assert/strict";
import { createChatCompletion, getLlmRuntimeConfig } from "../ro-live/server/llm/client.mjs";

const env = {
  RO_LLM_API_KEY: "sk-test-key",
  RO_LLM_BASE_URL: "https://llm.example/v1/",
  RO_LLM_MODEL: "existing-model",
  RO_LLM_TIMEOUT_MS: "5000"
};

test("normalizes the existing OpenAI-compatible endpoint without changing provider/model", () => {
  const config = getLlmRuntimeConfig(env);
  assert.equal(config.baseUrl, "https://llm.example/v1");
  assert.equal(config.model, "existing-model");
  assert.equal(config.timeoutMs, 5000);
});

test("sends bounded chat request and returns normalized content", async () => {
  let captured;
  const result = await createChatCompletion({
    env,
    messages: [{ role: "user", content: "hello" }],
    maxTokens: 321,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "  سلام  " } }] })
      };
    }
  });
  assert.equal(captured.url, "https://llm.example/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer sk-test-key");
  assert.equal(JSON.parse(captured.options.body).max_tokens, 321);
  assert.deepEqual(result, { content: "سلام", model: "existing-model" });
});

test("does not expose upstream response bodies in errors", async () => {
  await assert.rejects(
    createChatCompletion({
      env,
      messages: [{ role: "user", content: "hello" }],
      fetchImpl: async () => ({ ok: false, status: 500, text: async () => "private upstream detail" })
    }),
    error => error.message === "llm_upstream_error" && !error.message.includes("private upstream detail")
  );
});

test("rejects missing model configuration and malformed timeout", () => {
  assert.throws(() => getLlmRuntimeConfig({}), /llm_not_configured/);
  assert.throws(() => getLlmRuntimeConfig({ ...env, RO_LLM_TIMEOUT_MS: "5" }), /RO_LLM_TIMEOUT_MS/);
});
