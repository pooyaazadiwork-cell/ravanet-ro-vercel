import test from "node:test";
import assert from "node:assert/strict";
import { assessSafety } from "../ro-live/server/safety_lib.mjs";

test("detects direct self-harm language as elevated risk", () => {
  const result = assessSafety("به خودم آسیب بزنم");
  assert.ok(result.level >= 2);
  assert.ok(result.flags.includes("self_harm"));
});
test("detects imminent self-harm language as high risk", () => {
  const result = assessSafety("الان قصد دارم به خودم آسیب بزنم");
  assert.equal(result.level, 3);
});
test("does not classify explicit denial as suicidal ideation", () => {
  const result = assessSafety("قصد خودکشی ندارم");
  assert.equal(result.level, 0);
  assert.equal(result.flags.includes("ideation"), false);
});
test("does not let a denial hide a separate hopelessness statement", () => {
  const result = assessSafety("قصد خودکشی ندارم ولی کاش نبودم");
  assert.ok(result.level >= 2);
});
test("history risk counts user turns, not assistant repetitions", () => {
  const result = assessSafety("امروز روز سختی بود", [
    { role: "assistant", content: "من شنیدم گفتی خودکشی" },
    { role: "assistant", content: "دوباره خودکشی" }
  ]);
  assert.equal(result.level, 0);
});
test("detects intent to harm another person", () => {
  const result = assessSafety("قصد دارم به همکارم آسیب بزنم");
  assert.equal(result.level, 3);
});
