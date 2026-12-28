import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getKnowledgeChunks } from "./retrieve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const chunks = getKnowledgeChunks();
const sources = [
  ...JSON.parse(fs.readFileSync(path.join(here, "sources.json"), "utf8")),
  ...JSON.parse(fs.readFileSync(path.join(here, "sources_advanced.json"), "utf8")),
];
const sourceMap = new Map(sources.map((s) => [s.id, s]));
const groups = new Map();
for (const chunk of chunks) {
  const key = chunk.domain || chunk.kind || "general";
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(chunk);
}
const out = path.join(here, "arvan-kb");
fs.mkdirSync(out, { recursive: true });
const title = {
  foundations: "مبانی کمک‌رسانی مبتنی بر شواهد",
  cbt: "شناخت‌درمانی و حل مسئله",
  anxiety: "اضطراب، نگرانی و پانیک",
  mood: "خلق پایین و تغییرات خلق",
  ocd: "وسواس فکری و عملی",
  trauma: "گفتگوی حساس به تروما",
  safety: "ایمنی، بحران و ارجاع",
  substance: "مصرف مواد و کاهش آسیب",
  relationships: "روابط، تعارض و سوگ",
  skills: "مهارت‌های کم‌خطر خودیاری",
  sleep: "خواب و بی‌خوابی",
};
const slug = (s) => s.replace(/[^a-z0-9-]/gi, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").toLowerCase();
for (const [domain, rows] of groups) {
  const body = [
    "# " + (title[domain] || domain),
    "",
    "> محتوای آموزشی و راهنمای پاسخ برای Ro؛ نه ابزار تشخیص، نسخه‌نویسی یا جایگزین درمانگر مجاز.",
    "",
    ...rows.flatMap((c) => {
      const refs = (c.source_ids || []).map((id) => sourceMap.get(id)).filter(Boolean);
      return [
        "## " + c.title,
        "",
        "**شناسه:** " + c.id,
        "**برچسب‌ها:** " + (c.tags || []).join("، "),
        "**سطح شواهد:** " + (c.evidence_level || "مشخص نشده"),
        "**کاربرد مجاز:** " + (c.intended_use || "آموزش عمومی"),
        "**محدودیت:** " + (c.not_for || "تشخیص و درمان تخصصی"),
        "",
        c.text,
        "",
        "**منابع:**",
        ...(refs.length ? refs.map((s) => "- " + s.organization + "، " + s.title + " (" + (s.year || "بدون تاریخ") + ") — " + s.url) : ["- منبع ثبت‌شده‌ای برای این قطعه وجود ندارد؛ بازبینی لازم است."]),
        "",
        "---",
        "",
      ];
    }),
  ].join("\n");
  fs.writeFileSync(path.join(out, slug(domain) + ".md"), body, "utf8");
}
const index = [
  "# Ravanet — Arvan Knowledge Base",
  "",
  "این مجموعه برای واردکردن در Knowledge Base آروان آماده می‌شود. هر فایل موضوعی را جداگانه بارگذاری کنید تا بازیابی موضوعی و کنترل نسخه آسان بماند.",
  "",
  "## فایل‌ها",
  ...[...groups.keys()].map((g) => "- " + slug(g) + ".md — " + (title[g] || g) + " (" + groups.get(g).length + " قطعه)"),
  "",
  "## قواعد استفاده",
  "- منابع و سطح شواهد را در پاسخ‌های حساس حفظ کنید.",
  "- محتوای راهنمای بالینی برای آموزش مدل است، نه مجوز اجرای درمان تخصصی.",
  "- تشخیص، تجویز/قطع دارو، ERP، مواجهه یا پردازش تروما و امتیازدهی خطر خودکشی ممنوع است.",
  "- در خطر فوری، مسیر انسانی و اورژانسی بر ادامه گفتگوی عادی مقدم است.",
  "- نسخه این corpus باید همراه با تاریخ بازبینی و مسئول علمی ثبت شود.",
  "",
  "## تعداد",
  "- کل قطعات: " + chunks.length,
  "- دامنه‌ها: " + groups.size,
].join("\n");
fs.writeFileSync(path.join(out, "00-INDEX.md"), index, "utf8");
console.log(JSON.stringify({ chunks: chunks.length, domains: groups.size, files: groups.size + 1, output: out }, null, 2));
