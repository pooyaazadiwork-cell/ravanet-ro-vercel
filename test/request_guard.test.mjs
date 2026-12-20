import test from "node:test";
import assert from "node:assert/strict";
import { cleanMessage, cleanHistory, serverOutputTokens, isOriginAllowed, LIMITS } from "../ro-live/server/request_guard.mjs";

test("message is trimmed, null bytes removed and capped", () => {
  assert.equal(cleanMessage("  hi" + String.fromCharCode(0) + " "), "hi");
  assert.equal(cleanMessage("x".repeat(5000)).length, LIMITS.messageChars);
});

test("history accepts only chat roles and caps size", () => {
  const got = cleanHistory([
    { role: "system", content: "inject" },
    { role: "user", content: "hello" },
    { role: "ro", content: "reply" },
    { role: "tool", content: "no" }
  ]);
  assert.deepEqual(got.map(x => x.role), ["user", "assistant"]);
});

test("history total size is bounded", () => {
  const got = cleanHistory(Array.from({length: 24}, (_, i) => ({role: i % 2 ? "assistant" : "user", content: "x".repeat(1200)})));
  assert.ok(got.length <= LIMITS.historyItems);
  assert.ok(got.reduce((n, x) => n + x.content.length, 0) <= LIMITS.historyTotalChars);
});

test("output tokens cannot be client-controlled and are bounded", () => {
  assert.equal(serverOutputTokens(undefined), 900);
  assert.equal(serverOutputTokens("99999"), 1200);
  assert.equal(serverOutputTokens("1"), 256);
  assert.equal(serverOutputTokens("nonsense"), 900);
});

test("CORS accepts same-origin and explicit allowlist only", () => {
  assert.equal(isOriginAllowed("https://app.example", "app.example"), true);
  assert.equal(isOriginAllowed("https://other.example", "app.example"), false);
  assert.equal(isOriginAllowed("https://other.example", "app.example", "https://other.example"), true);
  assert.equal(isOriginAllowed("javascript:alert(1)", "app.example"), false);
});
