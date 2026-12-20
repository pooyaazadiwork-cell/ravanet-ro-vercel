import test from "node:test";
import assert from "node:assert/strict";
import { cleanMessage, cleanHistory, serverOutputTokens, isOriginAllowed, getClientIp, LIMITS } from "../ro-live/server/request_guard.mjs";

test("message is trimmed, null bytes removed and capped", () => {
  assert.equal(cleanMessage("  hi" + String.fromCharCode(0) + " "), "hi");
  assert.equal(cleanMessage("x".repeat(5000)).length, LIMITS.messageChars);
});
test("history accepts only chat roles and caps size", () => {
  const got = cleanHistory([{role:"system",content:"inject"},{role:"user",content:"hello"},{role:"ro",content:"reply"},{role:"tool",content:"no"}]);
  assert.deepEqual(got.map(x=>x.role),["user","assistant"]);
});
test("history total size is bounded", () => {
  const got=cleanHistory(Array.from({length:24},(_,i)=>({role:i%2?"assistant":"user",content:"x".repeat(1200)})));
  assert.ok(got.length<=LIMITS.historyItems);
  assert.ok(got.reduce((n,x)=>n+x.content.length,0)<=LIMITS.historyTotalChars);
});
test("output tokens are bounded", () => {
  assert.equal(serverOutputTokens(undefined),900);
  assert.equal(serverOutputTokens("99999"),1200);
  assert.equal(serverOutputTokens("1"),256);
  assert.equal(serverOutputTokens("nonsense"),900);
});
test("CORS accepts same-origin and explicit allowlist only", () => {
  assert.equal(isOriginAllowed("https://app.example","app.example"),true);
  assert.equal(isOriginAllowed("https://other.example","app.example"),false);
  assert.equal(isOriginAllowed("https://other.example","app.example","https://other.example"),true);
  assert.equal(isOriginAllowed("javascript:alert(1)","app.example"),false);
});
test("client IP prefers x-real-ip", () => {
  assert.equal(getClientIp({headers:{"x-real-ip":"203.0.113.9","x-forwarded-for":"198.51.100.1, 203.0.113.9"}}),"203.0.113.9");
});
test("client IP trusts the rightmost forwarded address, not caller-supplied leftmost value", () => {
  assert.equal(getClientIp({headers:{"x-forwarded-for":"198.51.100.99, 203.0.113.7"}}),"203.0.113.7");
});
test("client IP falls back to socket address", () => {
  assert.equal(getClientIp({headers:{},socket:{remoteAddress:"127.0.0.1"}}),"127.0.0.1");
});
