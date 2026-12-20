/**
 * Product scope guard for Ro.
 * Ro supports mental wellness, self-understanding and personal growth;
 * it is not a general-purpose assistant, tutor, search engine or coding agent.
 * This guard detects explicit requests to perform unrelated tasks, not mere
 * mentions of unrelated subjects inside an emotional conversation.
 */
const TASK_PATTERNS = [
  /(?:حل|محاسبه|حساب)s*(?:کن|کنید|بکن|بکنید)?s*(?:اینs*)?(?:معادله|مسئله|سؤال|سوال|انتگرال|مشتق|ریاضی)/i,
  /(?:جواب|پاسخ)s*(?:اینs*)?(?:سؤال|سوال|تمرین|تکلیف)s*(?:رو|را)?s*(?:بده|بگو|بنویس)/i,
  /(?:کد|برنامه|اسکریپت)s*(?:بنویس|بزن|تولیدs*کن|دیباگs*کن)/i,
  /(?:ترجمه|معنی|املای|گرامر)s*(?:کن|بگو|اینs*متن)/i,
  /(?:پایتخت|جمعیت|قیمت|نرخ)s+(?:کشور|شهر|دلار|یورو)/i,
  /(?:خلاصه|تحلیل)s*(?:کن|بده)s*(?:اینs*)?(?:مقاله|کتاب|متن|خبر)/i,
  /(?:برنامه|پلن)s*(?:نویسی|نویسیs*کن|اکسل|پایتون|جاوااسکریپت)/i,
  /(?:تکلیف|مشق|سؤال|سوال)s*(?:مدرسه|دانشگاه|فیزیک|شیمی|ریاضی)/i,
];
const EMOTIONAL_CONTEXT = /استرس|اضطراب|نگران|ترس|غم|حالم|احساس|رابطه|خانواده|تنها|تنهایی|فشار|فرسوده|عصبان|خشم|سوگ|جدایی|اعتمادبه.?نفس|خودشناسی|ذهنم|افکارم|وسواس|حالs*روحی/i;

export function classifyProductScope(input) {
  const text = String(input ?? "").normalize("NFKC").trim();
  if (!text) return { allowed: true, reason: "empty" };
  const unrelatedTask = TASK_PATTERNS.some(pattern => pattern.test(text));
  if (!unrelatedTask) return { allowed: true, reason: "within_scope_or_ambiguous" };
  if (EMOTIONAL_CONTEXT.test(text) && !/(?:لطفاً|لطفا)?\s*(?:حل|محاسبه|ترجمه|کد|جواب)s*(?:کن|کنید|بده|بنویس)/i.test(text)) {
    return { allowed: true, reason: "emotional_context" };
  }
  return { allowed: false, reason: "general_assistant_request" };
}

export function outOfScopeReply() {
  return "من برای پاسخ‌گویی عمومی، حل تمرین، ترجمه یا برنامه‌نویسی طراحی نشدم. تمرکزم روی سلامت روان، خودشناسی و رشد فردیه. اگر این موضوع به حال روحی یا تجربه شخصی‌ات مربوطه، خوشحال می‌شم از همون زاویه همراهت باشم.";
}
