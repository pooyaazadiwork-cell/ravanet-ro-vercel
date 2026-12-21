/** Curated, non-clinical self-development journeys. Content is guidance, not treatment. */
export const JOURNEY_CATALOG = Object.freeze([
  Object.freeze({
    key:"self_awareness_basics",
    title:"شروع خودشناسی",
    description:"با مشاهده تجربه‌های روزمره، شناخت دقیق‌تری از خودت پیدا کن.",
    estimatedMinutes:12,
    steps:Object.freeze([
      Object.freeze({key:"notice",title:"مکث و مشاهده",prompt:"امروز در چه موقعیتی بیشتر متوجه خودت شدی؟ فقط آنچه رخ داد را توصیف کن.",estimatedMinutes:4}),
      Object.freeze({key:"name",title:"نام‌گذاری تجربه",prompt:"در آن موقعیت چه احساسی داشتی و چه نیازی برایت مهم بود؟",estimatedMinutes:4}),
      Object.freeze({key:"learn",title:"یک نکته از خودت",prompt:"از این تجربه چه نکته کوچکی درباره خودت می‌خواهی به خاطر بسپاری؟",estimatedMinutes:4})
    ])
  }),
  Object.freeze({
    key:"emotional_awareness",
    title:"آگاهی هیجانی",
    description:"احساسات را بدون قضاوت شناسایی کن و به پیام احتمالی آن‌ها توجه کن.",
    estimatedMinutes:15,
    steps:Object.freeze([
      Object.freeze({key:"identify",title:"تشخیص احساس",prompt:"اگر بخواهی حال این لحظه را نام‌گذاری کنی، چه واژه‌ای انتخاب می‌کنی؟",estimatedMinutes:5}),
      Object.freeze({key:"body_signal",title:"نشانه‌های تجربه",prompt:"این احساس را در بدن یا رفتار خودت چطور متوجه می‌شوی؟",estimatedMinutes:5}),
      Object.freeze({key:"need",title:"نیاز و پاسخ مهربانانه",prompt:"چه چیزی ممکن است در این لحظه به تو کمک کند؟",estimatedMinutes:5})
    ])
  }),
  Object.freeze({
    key:"thought_patterns",
    title:"شناخت الگوهای فکری",
    description:"میان اتفاق، برداشت ذهنی و پاسخ خودت تمایز بگذار.",
    estimatedMinutes:15,
    steps:Object.freeze([
      Object.freeze({key:"situation",title:"اتفاق چه بود؟",prompt:"یک موقعیت مشخص را بدون تفسیر و قضاوت شرح بده.",estimatedMinutes:5}),
      Object.freeze({key:"interpretation",title:"ذهن چه برداشتی کرد؟",prompt:"اولین فکری که درباره آن موقعیت از ذهنت گذشت چه بود؟",estimatedMinutes:5}),
      Object.freeze({key:"alternative",title:"نگاه دیگر",prompt:"چه توضیح دیگری ممکن است وجود داشته باشد؟ لازم نیست به نتیجه قطعی برسی.",estimatedMinutes:5})
    ])
  })
]);

export function getJourneyDefinition(key) {
  return JOURNEY_CATALOG.find(item=>item.key===key) || null;
}
