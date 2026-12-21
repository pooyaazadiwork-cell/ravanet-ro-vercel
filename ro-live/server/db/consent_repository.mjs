import { withUserTransaction, withIdentityTransaction } from "./client.mjs";

const PURPOSES = new Set(["conversation_storage","memory_storage","personalization","growth_tracking","journey_tracking","therapist_handoff","research_analytics"]);

export async function recordConsent({ verifiedUserId, purpose, policyVersion, granted }) {
  if (!PURPOSES.has(purpose)) throw new Error("invalid_consent_purpose");
  if (typeof policyVersion !== "string" || !policyVersion.trim() || policyVersion.length > 64) throw new Error("policy_version_required");
  if (typeof granted !== "boolean") throw new Error("consent_decision_required");
  return withUserTransaction(verifiedUserId, async (db) => {
    if (!granted) {
      await db.query(
        "UPDATE ro.consent_records SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = ro.current_user_id() AND purpose = $1 AND granted = TRUE AND revoked_at IS NULL",
        [purpose]
      );
    }
    const { rows } = await db.query(
      "INSERT INTO ro.consent_records(user_id,purpose,policy_version,granted,revoked_at) VALUES(ro.current_user_id(),$1,$2,$3,CASE WHEN $3 THEN NULL ELSE now() END) RETURNING id,purpose,granted,captured_at,revoked_at",
      [purpose, policyVersion.trim(), granted]
    );
    return rows[0];
  });
}

export async function hasCurrentConsent(db, purpose) {
  if (!PURPOSES.has(purpose)) throw new Error("invalid_consent_purpose");
  const { rows } = await db.query(
    "SELECT granted FROM ro.consent_records WHERE user_id = ro.current_user_id() AND purpose = $1 ORDER BY captured_at DESC LIMIT 1",
    [purpose]
  );
  return rows[0]?.granted === true;
}


/** Fetch the latest decisions for multiple purposes with one indexed query. */
export async function getCurrentConsents(db, purposes = ["conversation_storage","memory_storage"]) {
  const allowed = purposes.filter(purpose => PURPOSES.has(purpose));
  if (!allowed.length) return {};
  const { rows } = await db.query(
    `SELECT DISTINCT ON (purpose) purpose,granted
     FROM ro.consent_records
     WHERE user_id=ro.current_user_id() AND purpose=ANY($1::text[])
     ORDER BY purpose,captured_at DESC`,
    [allowed]
  );
  return Object.fromEntries(rows.map(row => [row.purpose, row.granted === true]));
}


/** Record an explicit consent decision after resolving a trusted server identity. */
export async function recordIdentityConsent({verifiedIdentity,purpose,policyVersion,granted}) {
  if(!verifiedIdentity||typeof verifiedIdentity.provider!=="string"||typeof verifiedIdentity.subject!=="string") throw new Error("verified_identity_required");
  if(!PURPOSES.has(purpose)) throw new Error("invalid_consent_purpose");
  if(typeof policyVersion!=="string"||!policyVersion.trim()||policyVersion.length>64) throw new Error("policy_version_required");
  if(typeof granted!=="boolean") throw new Error("consent_decision_required");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    if(!granted){
      await db.query(
        "UPDATE ro.consent_records SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=ro.current_user_id() AND purpose=$1 AND granted=TRUE AND revoked_at IS NULL",
        [purpose]
      );
    }
    const {rows}=await db.query(
      "INSERT INTO ro.consent_records(user_id,purpose,policy_version,granted,revoked_at) VALUES(ro.current_user_id(),$1,$2,$3,CASE WHEN $3 THEN NULL ELSE now() END) RETURNING id,purpose,policy_version,granted,captured_at,revoked_at",
      [purpose,policyVersion.trim(),granted]
    );
    return rows[0];
  });
}

/** Return the latest decision per purpose; missing decisions are explicitly false. */
export async function getConsentSnapshot({verifiedIdentity}) {
  if(!verifiedIdentity||typeof verifiedIdentity.provider!=="string"||typeof verifiedIdentity.subject!=="string") throw new Error("verified_identity_required");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const {rows}=await db.query(
      `SELECT DISTINCT ON (purpose) purpose,policy_version,granted,captured_at,revoked_at
       FROM ro.consent_records WHERE user_id=ro.current_user_id()
       ORDER BY purpose,captured_at DESC`
    );
    const latest=new Map(rows.map(row=>[row.purpose,row]));
    return [...PURPOSES].map(purpose=>{
      const row=latest.get(purpose);
      return {purpose,granted:row?.granted===true,policyVersion:row?.policy_version||null,capturedAt:row?.captured_at||null,revokedAt:row?.revoked_at||null};
    });
  });
}
