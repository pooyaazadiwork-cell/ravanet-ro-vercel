import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryRateLimiter } from "../ro-live/server/rate_limit.mjs";

test("instance limiter allows configured requests then blocks", () => {
  const allow = createMemoryRateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(allow("ip-a", 100).allowed, true);
  assert.equal(allow("ip-a", 101).allowed, true);
  assert.equal(allow("ip-a", 102).allowed, false);
});
test("instance limiter resets after the window", () => {
  const allow = createMemoryRateLimiter({ limit: 1, windowMs: 1000 });
  assert.equal(allow("ip-a", 100).allowed, true);
  assert.equal(allow("ip-a", 200).allowed, false);
  assert.equal(allow("ip-a", 1200).allowed, true);
});
test("instance limiter isolates keys", () => {
  const allow = createMemoryRateLimiter({ limit: 1, windowMs: 1000 });
  assert.equal(allow("ip-a", 100).allowed, true);
  assert.equal(allow("ip-b", 100).allowed, true);
});
