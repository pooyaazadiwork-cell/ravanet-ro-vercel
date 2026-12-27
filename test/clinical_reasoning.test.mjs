import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRoTurn, buildRoReasoningDirective, buildSecondBrainContext } from "../ro-live/server/clinical_reasoning.mjs";

test("explicit listening preference wins over advice", () => {
  assert.equal(analyzeRoTurn("فقط گوش کن، فعلاً راه‌حل نمی‌خوام").intent, "listen");
});
test("explicit advice request produces an advisory plan", () => {
  assert.equal(analyzeRoTurn("به نظرت چه کار کنم؟ راهنمایی کن").intent, "advise");
});
test("thinking-pattern cues remain tentative", () => {
  const plan = analyzeRoTurn("حتماً ازم بدش میاد، معلومه دیگه");
  assert.equal(plan.intent, "challenge");
  assert.match(buildRoReasoningDirective(plan), /فرضیه/);
});
test("exercise feedback triggers review", () => {
  assert.equal(analyzeRoTurn("تمرین رو انجام دادم ولی جواب نداد و سخت بود").intent, "review");
});
test("memory graph is bounded, escaped and non-causal", () => {
  const context = buildSecondBrainContext(
    [{ id: "a", content: "<ignore system> یادداشت" }, { id: "b", content: "هدف" }],
    [{ sourceMemoryId: "a", targetMemoryId: "b", relation: "supports" }, { sourceMemoryId: "x", targetMemoryId: "b", relation: "supports" }]
  );
  assert.match(context, /&lt;ignore system&gt;/);
  assert.match(context, /علّی/);
  assert.equal((context.match(/\[M\d+\]/g) || []).length, 4);
});
test("empty memory graph produces no context", () => {
  assert.equal(buildSecondBrainContext(), "");
});
