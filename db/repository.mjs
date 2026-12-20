import { randomBytes, createHash } from "node:crypto";
import { getPool, withUserTransaction, withIdentityTransaction } from "../ro-live/server/db/client.mjs";
import { hasCurrentConsent } from "../ro-live/server/db/consent_repository.mjs";

/** Use only provider + subject extracted from a cryptographically verified auth token. */
export async function resolveVerifiedIdentity(provider, subject) {
  if (typeof provider !== "string" || typeof subject !== "string") throw new Error("verified_identity_required");
  const { rows } = await getPool().query("SELECT ro.resolve_user_id($1,$2) AS user_id", [provider, subject]);
  return rows[0].user_id;
}

function requireCiphertext(value, keyVersion) {
  if (!Buffer.isBuffer(value) || value.length < 29) throw new Error("authenticated_ciphertext_required");
  if (typeof keyVersion !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(keyVersion)) throw new Error("encryption_key_version_required");
}

export async function createConversation({ verifiedUserId, titleCiphertext = null }) {
  if (titleCiphertext !== null && !Buffer.isBuffer(titleCiphertext)) throw new Error("invalid_title_ciphertext");
  return withUserTransaction(verifiedUserId, async (db) => {
    if (!(await hasCurrentConsent(db, "conversation_storage"))) throw new Error("conversation_storage_consent_required");
    const { rows } = await db.query("INSERT INTO ro.conversations(user_id,title_ciphertext) VALUES(ro.current_user_id(),$1) RETURNING id,created_at", [titleCiphertext]);
    return rows[0];
  });
}

export async function appendMessage({ verifiedUserId, conversationId, role, ciphertext, keyVersion, safetyLevel = 0 }) {
  requireCiphertext(ciphertext, keyVersion);
  if (!["user","assistant","system","professional"].includes(role)) throw new Error("invalid_message_role");
  if (!Number.isInteger(safetyLevel) || safetyLevel < 0 || safetyLevel > 4) throw new Error("invalid_safety_level");
  return withUserTransaction(verifiedUserId, async (db) => {
    if (!(await hasCurrentConsent(db, "conversation_storage"))) throw new Error("conversation_storage_consent_required");
    const { rows } = await db.query("INSERT INTO ro.messages(conversation_id,user_id,role,body_ciphertext,encryption_key_version,safety_level) VALUES($1,ro.current_user_id(),$2,$3,$4,$5) RETURNING id,created_at", [conversationId, role, ciphertext, keyVersion, safetyLevel]);
    return rows[0];
  });
}

export async function addMemoryItem({ verifiedUserId, kind, ciphertext, keyVersion, sourceMessageId = null, confidence = null, userConfirmed = false, expiresAt = null }) {
  requireCiphertext(ciphertext, keyVersion);
  if (!["user_reported_fact","ai_observation","professional_information","preference","goal"].includes(kind)) throw new Error("invalid_memory_kind");
  if (confidence !== null && (typeof confidence !== "number" || confidence < 0 || confidence > 1)) throw new Error("invalid_memory_confidence");
  return withUserTransaction(verifiedUserId, async (db) => {
    if (!(await hasCurrentConsent(db, "memory_storage"))) throw new Error("memory_storage_consent_required");
    const { rows } = await db.query("INSERT INTO ro.memory_items(user_id,kind,content_ciphertext,encryption_key_version,source_message_id,confidence,user_confirmed,expires_at) VALUES(ro.current_user_id(),$1,$2,$3,$4,$5,$6,$7) RETURNING id,kind,status,created_at", [kind, ciphertext, keyVersion, sourceMessageId, confidence, Boolean(userConfirmed), expiresAt]);
    return rows[0];
  });
}

export async function listActiveMemoryItems(verifiedUserId, limit = 50) {
  const safeLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
  return withUserTransaction(verifiedUserId, async (db) => {
    if (!(await hasCurrentConsent(db, "memory_storage"))) return [];
    const { rows } = await db.query("SELECT id,kind,content_ciphertext,encryption_key_version,confidence,user_confirmed,created_at,updated_at,expires_at FROM ro.memory_items WHERE user_id = ro.current_user_id() AND status = 'active' AND (expires_at IS NULL OR expires_at > now()) ORDER BY updated_at DESC LIMIT $1", [safeLimit]);
    return rows;
  });
}


/**
 * Link a second verified channel identity to the current account.
 * The caller must independently verify the existing session and the new provider identity.
 * Never call this with claims supplied by the browser without cryptographic verification.
 */
export async function linkVerifiedIdentity({ currentIdentity, newProvider, newSubject }) {
  if (typeof newProvider !== "string" || typeof newSubject !== "string") {
    throw new Error("verified_identity_required");
  }
  return withIdentityTransaction(currentIdentity?.provider, currentIdentity?.subject, async (db) => {
    const { rows } = await db.query(
      "SELECT ro.link_verified_identity(ro.current_user_id(),$1,$2) AS user_id",
      [newProvider, newSubject]
    );
    return rows[0].user_id;
  });
}


/** Create a 10-minute, single-use account-link token. Store only its digest. */
export async function createIdentityLinkToken({ verifiedIdentity }) {
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token).digest();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await withIdentityTransaction(verifiedIdentity?.provider, verifiedIdentity?.subject, async (db) => {
    await db.query(
      "INSERT INTO ro.identity_link_tokens(user_id,token_hash,expires_at) VALUES(ro.current_user_id(),$1,$2)",
      [digest, expiresAt]
    );
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

/** Called only after the Telegram webhook secret has been verified. */
export async function consumeIdentityLinkToken({ token, provider, subject }) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error("identity_link_token_invalid_or_expired");
  }
  if (typeof provider !== "string" || typeof subject !== "string") throw new Error("verified_identity_required");
  const digest = createHash("sha256").update(token, "utf8").digest();
  const { rows } = await getPool().query(
    "SELECT ro.consume_identity_link_token($1,$2,$3) AS user_id",
    [digest, provider, subject]
  );
  return rows[0].user_id;
}
