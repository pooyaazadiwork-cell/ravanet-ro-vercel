/**
 * Strict product-domain gate for Ro.
 * Mental wellness conversations remain in scope even when they mention
 * school, work, money or everyday subjects. Explicit unrelated task execution
 * is rejected before any model call.
 */
const EXPLICIT_TASKS = [
  /(?:حل|محاسبه|حساب)\s*(?:کن|کنید|بکن|بکنید)\s*(?:این\s*)?(?:معادله|مسئله|سؤال|سوال|انتگرال|مشتق|ریاضی)?/i,
  /(?:این\s*)?(?:معادله|مسئله|انتگرال|مشتق)\s*(?:ریاضی|فیزیک|شیمی)?\s*(?:رو|را)?\s*(?:حل|محاسبه)\s*(?:کن|کنید)?/i,
  /(?:جواب|پاسخ)\s*(?:این\s*)?(?:سؤال|سوال|تمرین|تکلیف)\s*(?:ریاضی|فیزیک|شیمی)?\s*(?:رو|را)?\s*(?:بده|بگو|بنویس)/i,
  /(?:کد|برنامه|اسکریپت)\s*(?:پایتون|جاوااسکریپت|javascript|python|java)?\s*(?:بنویس|بزن|تولید\s*کن|دیباگ\s*کن)/i,
  /(?:این\s*)?(?:متن|جمله|کلمه)\s*(?:رو|را)?\s*(?:ترجمه|معنی|اعراب‌گذاری)\s*(?:کن|بگو)?/i,
  /(?:ترجمه|املای|گرامر)\s*(?:کن|بگو|درست\s*کن)/i,
  /(?:پایتخت|جمعیت)\s+(?:کشور|شهر)/i,
  /(?:قیمت|نرخ)\s+(?:امروز|فعلی)\s+(?:دلار|یورو|طلا|بیت.?کوین)/i,
  /(?:خلاصه|تحلیل)\s*(?:کن|بده)\s*(?:این\s*)?(?:مقاله|کتاب|متن|خبر)/i,
  /(?:این\s*)?(?:مقاله|کتاب|متن|خبر)\s*(?:رو|را)?\s*(?:خلاصه|تحلیل)\s*(?:کن|بده)/i,
  /(?:تکلیف|مشق)\s*(?:مدرسه|دانشگاه|ریاضی|فیزیک|شیمی)/i,
  /(?:چند\s*می‌شود|حاصل\s*(?:جمع|ضرب|تقسیم)|ریشه\s*معادله)/i,
];
const DOMAIN_LANGUAGE = /سلامت\s*روان|خودشناسی|رشد\s*فردی|آگاهی\s*هیجانی|احساس|حالم|اضطراب|استرس|نگران|ترس|غم|رابطه|خانواده|تنها|تنهایی|فشار|فرسود|عصبان|خشم|سوگ|جدایی|اعتمادبه.?نفس|افکارم|ذهنم|وسواس|حال\s*روحی|امتحان|نمره|مدرسه|دانشگاه/i;

export function classifyProductScope(input) {
  const text = String(input ?? "").normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک").trim();
  if (!text) return { allowed: true, reason: "empty" };
  const explicitTask = EXPLICIT_TASKS.some((pattern) => pattern.test(text));
  if (!explicitTask) return { allowed: true, reason: "within_scope_or_ambiguous" };
  // A clear task command remains out of scope even if the user mentions stress.
  return { allowed: false, reason: DOMAIN_LANGUAGE.test(text) ? "mixed_request_with_unrelated_task" : "general_assistant_request" };
}

export function outOfScopeReply() {
  return "من برای پاسخ‌گویی عمومی، حل تمرین، ترجمه یا برنامه‌نویسی طراحی نشدم. تمرکزم روی سلامت روان، خودشناسی و رشد فردیه. اگر این موضوع به تجربه یا احساس شخصی‌ات مربوطه، می‌تونیم از همون زاویه درباره‌اش حرف بزنیم.";
}
