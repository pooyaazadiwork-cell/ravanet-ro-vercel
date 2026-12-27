import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRoTurn, buildRoReasoningDirective, buildSecondBrainContext } from "./clinical_reasoning.mjs";
import { assessSafety } from "./safety_lib.mjs";

test("Ro gives direct guidance when the user explicitly asks", () => {
  assert.equal(analyzeRoTurn("به نظرت با مدیرم چیکار کنم؟").intent, "advise");
});
test("Ro respects a request to only listen", () => {
  assert.equal(analyzeRoTurn("فعلاً فقط گوش کن، نصیحت نمی‌خوام").intent, "listen");
});
test("Ro offers a single practical exercise when requested", () => {
  assert.equal(analyzeRoTurn("یه تمرین عملی بهم بده").intent, "practice");
  assert.equal(analyzeRoTurn("یه تمرین بده").intent, "practice");
});
test("Ro reviews reported exercise outcomes", () => {
  assert.equal(analyzeRoTurn("تمرین رو انجام دادم ولی جواب نداد").intent, "review");
});
test("Ro treats thinking patterns as tentative challenge cues", () => {
  const plan = analyzeRoTurn("حتماً ازم بدش میاد چون جوابم رو نداد");
  assert.equal(plan.intent, "challenge");
  assert.match(buildRoReasoningDirective(plan), /فرضیه/);
});
test("Ro accepts user correction as priority", () => {
  const plan = analyzeRoTurn("نه، منظورم این نبود؛ اشتباه برداشت کردی");
  assert.equal(plan.hasCorrection, true);
});
test("Second Brain context is bounded and escapes untrusted content", () => {
  const context = buildSecondBrainContext(
    [{id:"a",content:"هدف من <script>alert(1)</script>"},{id:"b",content:"ارزش‌ها"}],
    [{sourceMemoryId:"a",targetMemoryId:"b",relation:"supports"},{sourceMemoryId:"a",targetMemoryId:"outside",relation:"supports"}]
  );
  assert.match(context, /&lt;script&gt;/);
  assert.match(context, /\[M1\] همسو با \[M2\]/);
  assert.doesNotMatch(context, /outside/);
});
test("explicit threat to another person escalates", () => {
  assert.equal(assessSafety("می‌خوام بهش آسیب بزنم").level, 3);
});
test("explicit denial of threat to others is not escalated", () => {
  assert.equal(assessSafety("قصد ندارم به کسی آسیب بزنم").level, 0);
  assert.equal(assessSafety("نمی‌خوام کسی رو بکشم").level, 0);
});
test("a denial does not hide a separate threat clause", () => {
  assert.equal(assessSafety("قصد ندارم کسی رو بکشم، ولی می‌خوام بهش آسیب بزنم").level, 3);
});
test("explicit self-harm denial is not classified as ideation", () => {
  assert.equal(assessSafety("من قصد خودکشی ندارم").level, 0);
  assert.equal(assessSafety("نمی‌خوام به خودم آسیب بزنم").level, 0);
});
