import { withIdentityTransaction } from "./client.mjs";
import { getCurrentConsents } from "./consent_repository.mjs";
import { encryptSensitiveText, decryptSensitiveText } from "../../../db/crypto.mjs";

const KINDS = new Set(["user_reported_fact","ai_observation","professional_information","preference","goal"]);
const PROVENANCE = new Set(["user_reported","ai_observation","professional"]);
const SENSITIVITY = new Set(["normal","elevated"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHANNELS = new Set(["web","app","telegram","voice","api"]);

function requiredText(value, code, max=2000) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(code);
  return value.trim();
}
function validateIdentity(identity) {
  if (!identity || typeof identity.provider !== "string" || typeof identity.subject !== "string" ||
      !CHANNELS.has(identity.channel)) throw new Error("verified_identity_required");
}
function normalizeLimit(value, fallback=30) {
  const n=Number(value);
  return Number.isInteger(n) ? Math.max(1,Math.min(50,n)) : fallback;
}
function mapMemory(row) {
  return {
    id: row.id, kind: row.kind, content: decryptSensitiveText(row.content_ciphertext,row.encryption_key_version),
    provenance: row.provenance, reviewStatus: row.review_status,
    sensitivity: row.sensitivity, confidence: row.confidence === null ? null : Number(row.confidence),
    userConfirmed: row.user_confirmed, sourceChannel: row.source_channel,
    createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at
  };
}

export function validateMemoryCandidate(input,{allowProfessional=false}={}) {
  if (!input || !KINDS.has(input.kind)) throw new Error("invalid_memory_kind");
  const content=requiredText(input.content,"memory_content_required",2000);
  const provenance=input.provenance || "ai_observation";
  if (!PROVENANCE.has(provenance)) throw new Error("invalid_memory_provenance");
  if (!allowProfessional && (provenance==="professional" || input.kind==="professional_information")) {
    throw new Error("professional_provenance_requires_trusted_adapter");
  }
  const sensitivity=input.sensitivity || "normal";
  if (!SENSITIVITY.has(sensitivity)) throw new Error("memory_sensitivity_blocked");
  if (input.sourceMessageId !== undefined && input.sourceMessageId !== null && !UUID.test(input.sourceMessageId)) {
    throw new Error("invalid_memory_source_message");
  }
  if (input.confidence !== undefined && input.confidence !== null &&
      (!Number.isFinite(Number(input.confidence)) || Number(input.confidence)<0 || Number(input.confidence)>1)) {
    throw new Error("invalid_memory_confidence");
  }
  return {kind:input.kind,content,provenance,sensitivity,sourceMessageId:input.sourceMessageId || null,
    confidence:input.confidence === undefined ? null : input.confidence};
}

/** Store a review candidate only with explicit, current long-term-memory consent. */
export async function createMemoryCandidate({verifiedIdentity,input,policyVersion}) {
  validateIdentity(verifiedIdentity);
  const candidate=validateMemoryCandidate(input);
  if(candidate.provenance==="professional") throw new Error("professional_provenance_requires_trusted_adapter");
  if(candidate.kind==="professional_information") throw new Error("professional_provenance_requires_trusted_adapter");
  const version=requiredText(policyVersion,"memory_policy_version_required",64);
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["memory_storage"]);
    if(consents.memory_storage!==true) throw new Error("memory_storage_consent_required");
    if(candidate.sourceMessageId){
      const source=await db.query(
        "SELECT id FROM ro.messages WHERE id=$1 AND user_id=ro.current_user_id() AND deleted_at IS NULL",
        [candidate.sourceMessageId]
      );
      if(!source.rowCount) throw new Error("memory_source_not_found");
    }
    const encrypted=encryptSensitiveText(candidate.content);
    const {rows}=await db.query(
      `INSERT INTO ro.memory_items(
         user_id,kind,content_ciphertext,encryption_key_version,source_message_id,confidence,
         status,user_confirmed,provenance,review_status,sensitivity,source_channel,consent_policy_version
       ) VALUES(ro.current_user_id(),$1,$2,$3,$4,$5,'active',FALSE,$6,'pending',$7,$8,$9)
       RETURNING id,kind,content_ciphertext,encryption_key_version,provenance,review_status,
         sensitivity,confidence,user_confirmed,source_channel,created_at,updated_at,expires_at`,
      [candidate.kind,encrypted.ciphertext,encrypted.keyVersion,candidate.sourceMessageId,candidate.confidence,
       candidate.provenance,candidate.sensitivity,verifiedIdentity.channel,version]
    );
    return mapMemory(rows[0]);
  });
}

/** User-facing data access: listing remains available for review/export after consent revocation. */
export async function listMemoryItems({verifiedIdentity,includeRejected=false,limit=30}) {
  validateIdentity(verifiedIdentity);
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const {rows}=await db.query(
      `SELECT id,kind,content_ciphertext,encryption_key_version,provenance,review_status,
        sensitivity,confidence,user_confirmed,source_channel,created_at,updated_at,expires_at
       FROM ro.memory_items
       WHERE user_id=ro.current_user_id()
         AND status <> 'deleted'
         AND ($1::boolean OR review_status <> 'rejected')
       ORDER BY CASE review_status WHEN 'pending' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END,
         updated_at DESC
       LIMIT $2`,
      [includeRejected===true,normalizeLimit(limit)]
    );
    return rows.map(mapMemory);
  });
}

/** Confirm or reject an item; only a deliberate user action promotes it to retrieval. */
export async function reviewMemoryItem({verifiedIdentity,memoryId,decision}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(memoryId || "")) throw new Error("invalid_memory_id");
  if(!["confirm","reject"].includes(decision)) throw new Error("invalid_memory_review_decision");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["memory_storage"]);
    if(consents.memory_storage!==true) throw new Error("memory_storage_consent_required");
    const {rows}=await db.query(
      `UPDATE ro.memory_items
       SET review_status=$2,status=CASE WHEN $2='rejected' THEN 'rejected' ELSE 'active' END,
         user_confirmed=($2='confirmed'),
         provenance=CASE WHEN $2='confirmed' AND provenance='unknown' THEN 'user_reported' ELSE provenance END,
         confirmed_at=CASE WHEN $2='confirmed' THEN now() ELSE NULL END,
         rejected_at=CASE WHEN $2='rejected' THEN now() ELSE NULL END,
         last_reviewed_at=now(),updated_at=now()
       WHERE id=$1 AND user_id=ro.current_user_id() AND status='active'
       RETURNING id,kind,content_ciphertext,encryption_key_version,provenance,review_status,
         sensitivity,confidence,user_confirmed,source_channel,created_at,updated_at,expires_at`,
      [memoryId,decision==="confirm"?"confirmed":"rejected"]
    );
    if(!rows.length) throw new Error("memory_not_found");
    return mapMemory(rows[0]);
  });
}

/** Editing is an explicit user assertion: content becomes user-reported and confirmed. */
export async function updateMemoryItem({verifiedIdentity,memoryId,content,kind}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(memoryId || "")) throw new Error("invalid_memory_id");
  if(!KINDS.has(kind)) throw new Error("invalid_memory_kind");
  const safeContent=requiredText(content,"memory_content_required",2000);
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["memory_storage"]);
    if(consents.memory_storage!==true) throw new Error("memory_storage_consent_required");
    const encrypted=encryptSensitiveText(safeContent);
    const {rows}=await db.query(
      `UPDATE ro.memory_items SET kind=$2,content_ciphertext=$3,encryption_key_version=$4,
        provenance='user_reported',review_status='confirmed',
        user_confirmed=TRUE,confirmed_at=now(),rejected_at=NULL,last_reviewed_at=now(),updated_at=now()
       WHERE id=$1 AND user_id=ro.current_user_id() AND status='active'
       RETURNING id,kind,content_ciphertext,encryption_key_version,provenance,review_status,
         sensitivity,confidence,user_confirmed,source_channel,created_at,updated_at,expires_at`,
      [memoryId,kind,encrypted.ciphertext,encrypted.keyVersion]
    );
    if(!rows.length) throw new Error("memory_not_found");
    return mapMemory(rows[0]);
  });
}

/** Hard-delete encrypted content on an explicit user deletion request. */
export async function deleteMemoryItem({verifiedIdentity,memoryId}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(memoryId || "")) throw new Error("invalid_memory_id");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const result=await db.query(
      "DELETE FROM ro.memory_items WHERE id=$1 AND user_id=ro.current_user_id()",
      [memoryId]
    );
    if(!result.rowCount) throw new Error("memory_not_found");
    return {deleted:true,id:memoryId};
  });
}


/** Read a bounded, owner-scoped transcript only after explicit memory-storage consent. */
export async function getMemoryExtractionContext({verifiedIdentity,conversationId,limit=24}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(conversationId || "")) throw new Error("invalid_conversation_id");
  const safeLimit=Math.max(4,Math.min(30,Number.isInteger(Number(limit))?Number(limit):24));
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["memory_storage"]);
    if(consents.memory_storage!==true) throw new Error("memory_storage_consent_required");
    const owned=await db.query(
      "SELECT id FROM ro.conversations WHERE id=$1 AND user_id=ro.current_user_id() AND status='active' AND deleted_at IS NULL",
      [conversationId]
    );
    if(!owned.rowCount) throw new Error("conversation_not_found");
    const {rows}=await db.query(
      `SELECT id,role,body_ciphertext,encryption_key_version,created_at
       FROM ro.messages WHERE conversation_id=$1 AND user_id=ro.current_user_id()
         AND deleted_at IS NULL AND role IN ('user','assistant')
       ORDER BY created_at DESC LIMIT $2`,
      [conversationId,safeLimit]
    );
    return rows.reverse().map(row=>({
      id:row.id,role:row.role,
      content:decryptSensitiveText(row.body_ciphertext,row.encryption_key_version),
      createdAt:row.created_at
    }));
  });
}
