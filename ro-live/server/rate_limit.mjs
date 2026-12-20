/**
 * Rate limiting for Ro chat.
 * Upstash mode is shared across serverless instances. The in-memory fallback
 * is best-effort only and must never be described as distributed protection.
 */
const localBuckets = new Map();
export function createMemoryRateLimiter({ limit = 20, windowMs = 60_000, maxKeys = 5000 } = {}) {
  return function allow(key, now = Date.now()) {
    const id = String(key || "unknown").slice(0, 160);
    let bucket = localBuckets.get(id);
    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = { startedAt: now, count: 0 };
    }
    bucket.count += 1;
    localBuckets.set(id, bucket);
    if (localBuckets.size > maxKeys) {
      for (const [k, v] of localBuckets) {
        if (now - v.startedAt >= windowMs) localBuckets.delete(k);
        if (localBuckets.size <= maxKeys) break;
      }
      if (localBuckets.size > maxKeys) localBuckets.delete(localBuckets.keys().next().value);
    }
    return { allowed: bucket.count <= limit, remaining: Math.max(0, limit - bucket.count), mode: "instance" };
  };
}

const localAllow = createMemoryRateLimiter();
export async function checkChatRateLimit(ip, env = process.env) {
  const limit = Math.max(1, Math.min(120, Number(env.RO_CHAT_RATE_LIMIT || 20)));
  const windowSeconds = 60;
  const url = String(env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || "");
  if (url && token) {
    const response = await fetch(url + "/pipeline", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", "ro:chat:" + String(ip || "unknown").slice(0, 120)], ["EXPIRE", "ro:chat:" + String(ip || "unknown").slice(0, 120), windowSeconds, "NX"]]),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) throw new Error("rate_limit_store_unavailable");
    const result = await response.json();
    const count = Number(result?.[0]?.result);
    if (!Number.isFinite(count)) throw new Error("rate_limit_store_invalid_response");
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), mode: "distributed" };
  }
  return localAllow(ip);
}
