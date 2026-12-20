import test from "node:test";
import assert from "node:assert/strict";
import { classifyProductScope, outOfScopeReply } from "../ro-live/server/domain_guard.mjs";

test("rejects explicit unrelated math solving", () => {
  assert.equal(classifyProductScope("این معادله رو حل کن").allowed, false);
});
test("rejects coding, translation and homework requests", () => {
  for (const text of ["یه کد پایتون بنویس", "این متن رو ترجمه کن", "جواب این تمرین ریاضی رو بده"]) {
    assert.equal(classifyProductScope(text).allowed, false, text);
  }
});
test("allows emotional conversations that mention school subjects", () => {
  assert.equal(classifyProductScope("برای امتحان ریاضی خیلی استرس دارم").allowed, true);
  assert.equal(classifyProductScope("از نمره فیزیکم ناراحتم و احساس شکست دارم").allowed, true);
});
test("does not block core mental wellness requests", () => {
  for (const text of ["چطور با اضطرابم کنار بیام؟", "از رابطه‌ام خسته شدم", "کمکم کن خودم رو بهتر بشناسم"]) {
    assert.equal(classifyProductScope(text).allowed, true, text);
  }
});
test("returns a clear product boundary", () => {
  assert.match(outOfScopeReply(), /سلامت روان/);
});
