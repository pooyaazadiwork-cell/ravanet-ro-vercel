import { createHmac, timingSafeEqual } from "node:crypto";

const CHANNELS = new Set(["web","app","telegram","voice","api"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSecret(env = process.env) {
  const secret = env.RO_INTERNAL_AUTH_SECRET || "";
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("internal_identity_secret_not_configured");
  return secret;
}

/** Server-to-server only. Never expose this signing function or secret to browsers. */
export function signIdentityAssertion(identity, env = process.env, now = Date.now()) {
  const payload = {
    provider: String(identity.provider || ""),
    subject: String(identity.subject || ""),
    channel: identity.channel,
    requestId: identity.requestId,
    issuedAt: Math.floor(now / 1000),
    conversationId: identity.conversationId || null,
    externalMessageId: identity.externalMessageId || null
  };
  validatePayload(payload, Math.floor(now / 1000), 0);
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", getSecret(env)).update(encoded).digest("hex");
  return { assertion: encoded, signature };
}

function validatePayload(payload, nowSeconds, maxAgeSeconds) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid_identity_assertion");
  if (typeof payload.provider !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(payload.provider)) throw new Error("invalid_identity_provider");
  if (typeof payload.subject !== "string" || !payload.subject.trim() || payload.subject.length > 255) throw new Error("invalid_identity_subject");
  if (!CHANNELS.has(payload.channel)) throw new Error("invalid_identity_channel");
  if (!UUID.test(payload.requestId || "")) throw new Error("invalid_request_id");
  if (!Number.isInteger(payload.issuedAt) || Math.abs(nowSeconds - payload.issuedAt) > maxAgeSeconds) throw new Error("identity_assertion_expired");
  if (payload.conversationId !== null && payload.conversationId !== undefined && !UUID.test(payload.conversationId)) throw new Error("invalid_conversation_id");
  if (payload.externalMessageId !== null && payload.externalMessageId !== undefined &&
      (typeof payload.externalMessageId !== "string" || !payload.externalMessageId.trim() || payload.externalMessageId.length > 255)) {
    throw new Error("invalid_external_message_id");
  }
  return {
    provider: payload.provider,
    subject: payload.subject,
    channel: payload.channel,
    requestId: payload.requestId,
    conversationId: payload.conversationId || null,
    externalMessageId: payload.externalMessageId || null
  };
}

export function verifyIdentityAssertion(req, env = process.env, now = Date.now()) {
  const encoded = req.headers?.["x-ro-identity"];
  const signature = req.headers?.["x-ro-signature"];
  if (typeof encoded !== "string" || encoded.length > 4096 ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) {
    throw new Error("identity_assertion_required");
  }
  const expected = createHmac("sha256", getSecret(env)).update(encoded).digest();
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new Error("invalid_identity_signature");
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); }
  catch { throw new Error("invalid_identity_assertion"); }
  const maxAge = Math.min(180, Math.max(30, Number(env.RO_IDENTITY_ASSERTION_MAX_AGE_SECONDS || 90)));
  return validatePayload(payload, Math.floor(now / 1000), maxAge);
}
