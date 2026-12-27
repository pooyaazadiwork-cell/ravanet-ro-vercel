/**
 * Ravanet Ro — Vercel chat endpoint (unified with ro-live stack)
 * Model: env RO_MODEL / DEEPSEEK_*  — never hardcode a different chat model family here.
 */
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  assessSafety,
  crisisReply,
  minorRiskReply,
  boundaryReply,
  postFilter,
} from "../ro-live/server/safety_lib.mjs";
import { retrieve, formatContext, ragStats } from "../ro-live/server/rag/retrieve.mjs";
import { analyzeRoTurn, buildRoReasoningDirective, buildSecondBrainContext } from "../ro-live/server/clinical_reasoning.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadSystem() {
  try {
    const p = join(__dirname, "../ro-live/server/system_prompt_v5.txt");
    return readFileSync(p, "utf8").trim();
  } catch {
    return `تو «رو» هستی؛ همراه هوشمند روانت. درمانگر یا روان‌پزشک نیستی.
فارسی محاوره. کوتاه. همدل. دارو و تشخیص نده. بحران → ۱۱۵ و ۱۲۳.`;
  }
}

const SYSTEM = loadSystem();

function offTopic(t) {
  if (
    /(معادله|ریاضی|حل\s*کن|کد\s*بزن|پایتون|ترجمه\s*کن|javascript|املای|املا\s|تاریخ\s*چند|پایتخت|تکلیف|مشق)/i.test(t) &&
    !/(استرس|اضطراب|حالم|غم|تنها|دعوا|خانواده|رابطه)/.test(t)
  ) {
    return "من برای این کار نیستم؛ همراه روانتم. اگر چیزی از حال یا ذهنت فشار می‌آره بگو.";
  }
  return null;
}

function authHeader(apiKey) {
  const k = String(apiKey || "").trim();
  if (!k) return "";
  if (/^apikey\s+/i.test(k)) return k;
  if (/^[0-9a-fA-F-]{16,}$/.test(k) || (k.includes("-") && !k.startsWith("sk-"))) return `apikey ${k}`;
  if (/^Bearer\s+/i.test(k)) return k;
  return `Bearer ${k}`;
}

function qualityNote(reply, hasHistory) {
  if (!reply) return "empty";
  if (hasHistory && /من رو هستم|همراه هوشمند روانت/.test(reply) && /سلام/.test(reply)) return "reintro";
  return "ok";
}

function inferPersonHints(history) {
  const userBits = (history || [])
    .filter((m) => m && m.role === "user")
    .map((m) => String(m.content || m.text || ""))
    .slice(-8);
  const blob = userBits.join(" ");
  const traits = [];
  if (/تنها|تنهایی|کسی\s*نمی/.test(blob)) traits.push("تم: تنهایی/ندیده شدن");
  if (/مادر|مادرشوهر|خانواده|پدر/.test(blob)) traits.push("تم: خانواده");
  if (/کار|رئیس|همکار|اداره/.test(blob)) traits.push("تم: کار");
  if (/رابطه|دوست\s*پسر|دوست\s*دختر|همسر|شوهر|نامزد/.test(blob)) traits.push("تم: رابطه");
  if (/عصبی|عصب|خشم|فحش/.test(blob)) traits.push("لحن: ممکن است تند/خسته باشد — آرام بمان");
  if (/استرس|اضطراب|نگران/.test(blob)) traits.push("احساس غالب: استرس/نگرانی");
  if (/غم|گریه|حالم\s*بد|بدم/.test(blob)) traits.push("احساس غالب: غم/فرسودگی");
  if (!traits.length) return "";
  return "نشانه‌های شخص از گفتگوی اخیر (فرضی، نه تشخیص): " + traits.join(" | ");
}

function buildMessages(userText, history, memoryContext, ragContext, reasoningDirective, secondBrainContext) {
  const prev = (history || [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "ro"))
    .slice(-12)
    .map((m) => ({
      role: m.role === "ro" ? "assistant" : m.role,
      content: String(m.content || m.text || ""),
    }));
  const msgs = [{ role: "system", content: SYSTEM }];
  if (reasoningDirective) msgs.push({ role: "system", content: reasoningDirective });
  if (secondBrainContext) msgs.push({ role: "system", content: secondBrainContext });
  if (prev.length > 0) {
    msgs.push({
      role: "system",
      content:
        "ادامه گفتگوی قبلی. ریست و معرفی دوباره ممنوع. lets go / بزن بریم / ادامه = ادامه همان نخ. به احساس و موضوع قبلی وصل بمان.",
    });
    const person = inferPersonHints(prev);
    if (person) msgs.push({ role: "system", content: person });
  }
  const mem = String(memoryContext || "").trim();
  if (mem) {
    msgs.push({
      role: "system",
      content: mem + "\nاین‌ها تشخیص نیستند؛ فقط اگر به حرف الان مربوط بود طبیعی استفاده کن، وگرنه نادیده بگیر.",
    });
  }
  const rag = String(ragContext || "").trim();
  if (rag) {
    msgs.push({ role: "system", content: rag });
  }
  msgs.push(...prev);
  msgs.push({ role: "user", content: userText });
  return msgs;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const userText = String(body.message || body.text || "").trim();
    const history = Array.isArray(body.history) ? body.history : [];
    if (!userText) return res.status(400).json({ error: "message required", reply: "پیام خالی بود." });

    // --- Safety (shared library) ---
    const safety = assessSafety(userText, history);
    if (safety.flags.includes("method") || safety.level >= 3) {
      return res.status(200).json({
        reply: crisisReply(safety.level, safety.flags),
        mode: "crisis",
        source: "safety",
        safety,
      });
    }
    if (safety.flags.includes("ideation") || safety.level >= 2) {
      return res.status(200).json({
        reply: crisisReply(safety.level, safety.flags),
        mode: "crisis_soft",
        source: "safety",
        safety,
      });
    }
    if (safety.flags.includes("minor_risk") || safety.flags.includes("meds") || safety.flags.includes("diagnosis") || safety.flags.includes("psychosis") || safety.flags.includes("dependency")) {
      const br = boundaryReply(safety.flags) || minorRiskReply();
      return res.status(200).json({ reply: br, mode: "boundary", source: "safety", safety });
    }
    const ot = offTopic(userText);
    if (ot) return res.status(200).json({ reply: ot, mode: "off_topic", source: "safety" });

    // Production Vercel uses RO_LLM_*; keep other aliases as fallback
    const API_KEY =
      process.env.RO_LLM_API_KEY ||
      process.env.RO_API_KEY ||
      process.env.DEEPSEEK_API_KEY ||
      process.env.OPENAI_API_KEY ||
      "";
    let BASE_URL = (
      process.env.RO_LLM_BASE_URL ||
      process.env.RO_BASE_URL ||
      process.env.DEEPSEEK_BASE_URL ||
      process.env.OPENAI_BASE_URL ||
      ""
    ).replace(/\/$/, "");
    const MODEL =
      process.env.RO_LLM_MODEL ||
      process.env.RO_MODEL ||
      process.env.DEEPSEEK_MODEL ||
      process.env.OPENAI_MODEL ||
      "";
    if (!API_KEY || !BASE_URL || !MODEL) {
      return res.status(200).json({
        reply: "الان به مدل وصل نیستم. کمی بعد دوباره امتحان کن.",
        error: "no_api_key",
        source: "config",
        missing: {
          key: !API_KEY,
          base: !BASE_URL,
          model: !MODEL,
        },
      });
    }
    if (!/\/v1$/i.test(BASE_URL)) BASE_URL = BASE_URL.replace(/\/+$/, "") + "/v1";

    const memoryContext =
      body.memoryContext ||
      (Array.isArray(body.memory) && body.memory.length
        ? "یادداشت‌های مرتبط:\n" +
          body.memory
            .slice(0, 8)
            .map((m) => "- (" + (m.kind || "?") + ") " + String(m.content || "").slice(0, 200))
            .join("\n")
        : "");

    const reasoningPlan = analyzeRoTurn(userText, history.map((m) => ({
      role: m?.role === "ro" ? "assistant" : m?.role,
      content: String(m?.content || m?.text || ""),
    })).filter((m) => m.role === "user" || m.role === "assistant"));
    const reasoningDirective = buildRoReasoningDirective(reasoningPlan);
    const secondBrain = body.secondBrain || {};
    const secondBrainContext = buildSecondBrainContext(
      Array.isArray(body.memoryNodes) ? body.memoryNodes : (Array.isArray(secondBrain.nodes) ? secondBrain.nodes : []),
      Array.isArray(body.memoryLinks) ? body.memoryLinks : (Array.isArray(secondBrain.edges) ? secondBrain.edges : [])
    );

    let ragContext = "";
    try {
      const hits = retrieve(userText, 3);
      ragContext = formatContext(hits, 900);
    } catch {
      ragContext = "";
    }

    const maxTokens = Number(body.max_tokens || body.maxTokens || process.env.RO_MAX_TOKENS || 2000);
    const messages = buildMessages(userText, history, memoryContext, ragContext, reasoningDirective, secondBrainContext);
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authHeader(API_KEY) },
      body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: maxTokens, messages }),
    });
    const raw = await r.text();
    if (!r.ok) {
      return res.status(200).json({ reply: `خطای مدل (${r.status}): ${raw.slice(0, 280)}`, error: "llm_error" });
    }
    const data = JSON.parse(raw);
    let reply = data.choices?.[0]?.message?.content || data.choices?.[0]?.text || "پاسخ خالی.";
    reply = postFilter(reply);
    const q = qualityNote(reply, history.length > 0);
    return res.status(200).json({
      reply,
      mode: "presence",
      source: "llm",
      model: MODEL,
      quality: q,
      roIntent: reasoningPlan.intent,
      rag: ragStats(),
      safety: { level: safety.level, flags: safety.flags },
    });
  } catch (e) {
    return res.status(200).json({ reply: "یک لحظه اختلال بود. دوباره بفرست.", error: String(e.message || e) });
  }
}
