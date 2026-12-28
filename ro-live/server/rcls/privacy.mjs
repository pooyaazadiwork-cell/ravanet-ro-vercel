import { createHash } from "node:crypto";
import { keyedDigest } from "./identity.mjs";

const CRISIS = /(خودکشی|خودآسیبی|خودآزاری|آسیب به خود|نمی.?خواهم زنده|نمی.?خوام زنده|به زندگی پایان|suicid|self.?harm|kill myself)/i;
const SECRET = /(bearer\s+[a-z0-9._~+\/-]+=*|api[_-]?key\s*[:=]|password\s*[:=]|secret\s*[:=])/i;
const PII_PATTERNS = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  /(?:\+?\d[\d\s().-]{7,}\d)/g,
  /https?:\/\/\S+/gi,
  /(?:\b\d{1,3}\.){3}\d{1,3}\b/g,
];

export function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function inspectPrivacy(text) {
  const value = String(text || "");
  if (!value.trim()) return { allowed: false, reason: "empty" };
  if (CRISIS.test(value)) return { allowed: false, reason: "crisis_excluded" };
  if (SECRET.test(value)) return { allowed: false, reason: "possible_secret" };
  return { allowed: true, reason: "eligible_for_minimization" };
}

export function minimizeText(text, maxChars = 1200) {
  let value = String(text || "").normalize("NFKC")
    .replace(/[۰-۹]/g,(digit)=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g,(digit)=>String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  for (const pattern of PII_PATTERNS) value = value.replace(pattern, "[REDACTED]");
  value = value.replace(/(?:خیابان|کوچه|پلاک|واحد|آدرس)\s*[^،؛.\n]{3,}/gi, "[LOCATION_REDACTED]");
  value = value.replace(/\s+/g, " ").trim();
  return value.slice(0, Math.max(0, Math.min(Number(maxChars) || 1200, 4000)));
}

export function minimizeConversation(event,{hashSecret}={}) {
  const messages = Array.isArray(event?.messages) ? event.messages : [];
  const userMessages = messages.filter((m) => m?.role === "user").slice(-4);
  if (!userMessages.length) return { allowed: false, reason: "no_user_messages" };
  const joined = userMessages.map((m) => String(m.content || m.text || "")).join(" ");
  const gate = inspectPrivacy(joined);
  if (!gate.allowed) return gate;
  const minimized = minimizeText(joined, 1800);
  if (!minimized || minimized.length < 8) return { allowed: false, reason: "insufficient_signal" };
  return {
    allowed: true,
    payload: {
      text: minimized,
      message_count: userMessages.length,
      language_hint: /[\u0600-\u06FF]/.test(minimized) ? "fa" : "other",
      source_hash: hashSecret
        ? keyedDigest({value:messages.map((m) => m?.content || m?.text || "").join("|"),secret:hashSecret,purpose:"source-event"})
        : sha256(messages.map((m) => m?.content || m?.text || "").join("|")),
      minimized_at: new Date().toISOString(),
    },
  };
}
