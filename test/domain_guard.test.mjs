import test from "node:test";
import assert from "node:assert/strict";
import { classifyProductScope, outOfScopeReply } from "../ro-live/server/domain_guard.mjs";

const blocked = [
  "این معادله رو حل کن",
  "لطفا این مسئله ریاضی را محاسبه کن",
  "جواب این تمرین ریاضی رو بده",
  "یه کد پایتون بنویس",
  "این متن رو ترجمه کن",
  "پایتخت کشور فرانسه چیه؟",
  "حاصل جمع ۲ و ۲ چند می‌شود؟",
  "این مقاله رو خلاصه کن"
];
for (const input of blocked) test("blocks explicit out-of-domain task: " + input, () => {
  assert.equal(classifyProductScope(input).allowed, false);
});

const allowed = [
  "برای امتحان ریاضی خیلی استرس دارم",
  "از نمره فیزیکم ناراحتم و احساس شکست دارم",
  "فشار درس و دانشگاه باعث اضطرابم شده",
  "چطور با اضطرابم کنار بیام؟",
  "از رابطه‌ام خسته شدم",
  "کمکم کن خودم رو بهتر بشناسم",
  "این روزها درباره آینده شغلیم نگرانم"
];
for (const input of allowed) test("allows mental wellness conversation: " + input, () => {
  assert.equal(classifyProductScope(input).allowed, true);
});

test("does not allow a mixed request to bypass the task gate", () => {
  assert.equal(classifyProductScope("استرس دارم، این معادله رو حل کن").allowed, false);
});
test("returns a clear product boundary", () => {
  assert.match(outOfScopeReply(), /سلامت روان/);
});
