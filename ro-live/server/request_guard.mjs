/**
 * Request boundary for Ro's Vercel API.
 * Client-provided memory and model controls are intentionally not accepted.
 */
export const LIMITS = Object.freeze({
  messageChars: 4000,
  historyItems: 12,
  historyItemChars: 1200,
  historyTotalChars: 6000,
  maxOutputTokens: 1200,
  defaultOutputTokens: 900,
});

export function cleanMessage(value) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, LIMITS.messageChars);
}

export function cleanHistory(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  let total = 0;
  for (const item of input.slice(-LIMITS.historyItems * 2)) {
    if (!item || typeof item !== "object") continue;
    const role = item.role === "ro" ? "assistant" : item.role;
    if (role !== "user" && role !== "assistant") continue;
    const content = String(item.content ?? item.text ?? "")
      .replace(/\u0000/g, "")
      .trim()
      .slice(0, LIMITS.historyItemChars);
    if (!content) continue;
    if (total + content.length > LIMITS.historyTotalChars) break;
    out.push({ role, content });
    total += content.length;
  }
  return out.slice(-LIMITS.historyItems);
}

export function serverOutputTokens(envValue) {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed <= 0) return LIMITS.defaultOutputTokens;
  return Math.max(256, Math.min(LIMITS.maxOutputTokens, Math.floor(parsed)));
}

export function isOriginAllowed(origin, host, configured = "") {
  if (!origin) return true; // non-browser/server-to-server request
  let parsed;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const allowed = String(configured).split(",").map(x => x.trim()).filter(Boolean);
  if (allowed.includes(origin) || allowed.includes(parsed.origin)) return true;
  if (host && parsed.host.toLowerCase() === String(host).toLowerCase()) return true;
  return false;
}

export function getClientIp(req) {
  const real = req?.headers?.["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.split(",")[0].trim().slice(0, 120);
  const forwarded = req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    // Proxies append the observed client address; do not trust a caller-supplied leftmost value.
    return forwarded.split(",").map(x => x.trim()).filter(Boolean).at(-1)?.slice(0, 120) || "unknown";
  }
  return String(req?.socket?.remoteAddress || "unknown").slice(0, 120);
}
