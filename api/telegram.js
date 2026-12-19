/**
 * Telegram webhook for Ro — shares safety + system with chat.js stack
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
import { retrieve, formatContext } from "../ro-live/server/rag/retrieve.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sessions = new Map();

function loadSystem() {
  try {
    return readFileSync(join(__dirname, "../ro-live/server/system_prompt_v5.txt"), "utf8").trim();
  } catch {
    return "تو رو هستی؛ همراه روانت. درمانگر نیستی.";
  }
}
const SYSTEM = loadSystem();

function authHeader(apiKey) {
  const k = String(apiKey || "").trim();
  if (!k) return "";
  if (/^apikey\s+/i.test(k)) return k;
  if (/^[0-9a-fA-F-]{16,}$/.test(k) || (k.includes("-") && !k.startsWith("sk-"))) return `apikey ${k}`;
  if (/^Bearer\s+/i.test(k)) return k;
  return `Bearer ${k}`;
}

function offTopic(t) {
  if (/(معادله|ریاضی|حل\s*کن|پایتون|javascript|کد\s*بزن|تکلیف|املا)/i.test(t) && !/(استرس|اضطراب|حالم|غم|تنها|دعوا|خانواده|رابطه)/.test(t)) {
    return "من برای این کار نیستم؛ همراه روانتم. اگر چیزی از حال یا ذهنت فشار می‌آره بگو.";
  }
  return null;
}

async function callLLM(userText, history) {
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
  if (!API_KEY || !BASE_URL || !MODEL) return "الان به مدل وصل نیستم.";
  if (!/\/v1$/i.test(BASE_URL)) BASE_URL = BASE_URL.replace(/\/+$/, "") + "/v1";
  let rag = "";
  try {
    rag = formatContext(retrieve(userText, 3), 800);
  } catch {}
  const prev = (history || []).slice(-10);
  const messages = [{ role: "system", content: SYSTEM }];
  if (rag) messages.push({ role: "system", content: rag });
  messages.push(...prev);
  messages.push({ role: "user", content: userText });
  const r = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: authHeader(API_KEY) },
    body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: Number(process.env.RO_MAX_TOKENS || 2000), messages }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return "یک لحظه اختلال بود. دوباره بفرست.";
  return postFilter(data.choices?.[0]?.message?.content || "پاسخ خالی.");
}

async function handleMessage(chatId, text, token) {
  const key = String(chatId);
  if (!sessions.has(key)) sessions.set(key, []);
  const history = sessions.get(key);
  const safety = assessSafety(text, history);
  let reply;
  if (safety.flags.includes("method") || safety.level >= 2) {
    reply = crisisReply(safety.level, safety.flags);
  } else if (safety.flags.includes("meds") || safety.flags.includes("diagnosis") || safety.flags.includes("minor_risk")) {
    reply = boundaryReply(safety.flags) || minorRiskReply();
  } else if (offTopic(text)) {
    reply = offTopic(text);
  } else {
    reply = await callLLM(text, history);
  }
  history.push({ role: "user", content: text });
  history.push({ role: "assistant", content: reply });
  if (history.length > 24) history.splice(0, history.length - 24);
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: reply }),
  });
}

export default async function handler(req, res) {
  if (req.method === "GET") return res.status(200).json({ ok: true, service: "ro-telegram" });
  if (req.method !== "POST") return res.status(405).end();
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const msg = body.message || body.edited_message;
    if (!msg?.chat?.id) return res.status(200).json({ ok: true });
    const text = String(msg.text || "").trim();
    if (!text) return res.status(200).json({ ok: true });
    if (text === "/start") {
      sessions.delete(String(msg.chat.id));
      if (token) {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: msg.chat.id,
            text: "من رو هستم؛ همراه هوشمند روانت. درمانگر نیستم؛ اینجام که بشنوم.",
          }),
        });
      }
      return res.status(200).json({ ok: true });
    }
    if (token) await handleMessage(msg.chat.id, text, token);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(200).json({ ok: true, error: String(e.message || e) });
  }
}
