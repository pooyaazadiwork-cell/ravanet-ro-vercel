import { withIdentityTransaction } from "./client.mjs";
import { getCurrentConsents } from "./consent_repository.mjs";
import { encryptSensitiveText, decryptSensitiveText } from "../../../db/crypto.mjs";

const CHANNELS = new Set(["web","app","telegram","voice","api"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MOODS = new Set(["very_low","low","neutral","good","very_good","not_sure"]);

function requiredText(value, code, max=2000) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(code);
  return value.trim();
}
function validateIdentity(identity) {
  if (!identity || typeof identity.provider !== "string" || typeof identity.subject !== "string" || !CHANNELS.has(identity.channel)) {
    throw new Error("verified_identity_required");
  }
}
export function validateGrowthConsent(consents, origin="user_stated") {
  if (consents?.growth_tracking !== true) throw new Error("growth_tracking_consent_required");
  if (origin==="ai_suggestion" && consents?.personalization !== true) throw new Error("personalization_consent_required");
}
function mapGoal(row) {
  return {
    id: row.id,
    title: decryptSensitiveText(row.title_ciphertext,row.encryption_key_version),
    details: row.details_ciphertext ? decryptSensitiveText(row.details_ciphertext,row.encryption_key_version) : null,
    origin: row.origin, reviewStatus: row.review_status, status: row.status,
    targetDate: row.target_date, createdAt: row.created_at, updatedAt: row.updated_at,
    completedAt: row.completed_at
  };
}
function mapCheckin(row) {
  return {
    id: row.id, goalId: row.goal_id,
    note: decryptSensitiveText(row.note_ciphertext,row.encryption_key_version),
    moodLabel: row.mood_label, createdAt: row.created_at
  };
}

/** User-created goals are immediately confirmed; AI proposals must remain pending. */
export async function createGrowthGoal({verifiedIdentity,title,details=null,targetDate=null,origin="user_stated"}) {
  validateIdentity(verifiedIdentity);
  const safeTitle=requiredText(title,"growth_goal_title_required",180);
  const safeDetails=details===null?null:requiredText(details,"growth_goal_details_invalid",2000);
  if (!["user_stated","ai_suggestion"].includes(origin)) throw new Error("invalid_growth_goal_origin");
  if (targetDate!==null && (typeof targetDate!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || Number.isNaN(Date.parse(targetDate)))) {
    throw new Error("invalid_growth_target_date");
  }
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking","personalization"]);
    validateGrowthConsent(consents,origin);
    const titleEncrypted=encryptSensitiveText(safeTitle);
    const detailsEncrypted=safeDetails?encryptSensitiveText(safeDetails):null;
    const {rows}=await db.query(
      `INSERT INTO ro.growth_goals(user_id,title_ciphertext,details_ciphertext,encryption_key_version,origin,review_status,status,target_date)
       VALUES(ro.current_user_id(),$1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [titleEncrypted.ciphertext,detailsEncrypted?.ciphertext||null,titleEncrypted.keyVersion,origin,
       origin==="user_stated"?"confirmed":"pending",origin==="user_stated"?"active":"paused",targetDate]
    );
    return mapGoal(rows[0]);
  });
}

export async function listGrowthGoals({verifiedIdentity,includeArchived=false,limit=30}) {
  validateIdentity(verifiedIdentity);
  const n=Number(limit), safeLimit=Number.isInteger(n)?Math.max(1,Math.min(50,n)):30;
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking"]);
    validateGrowthConsent(consents);
    const {rows}=await db.query(
      `SELECT * FROM ro.growth_goals WHERE user_id=ro.current_user_id()
       AND ($1::boolean OR status <> 'archived')
       ORDER BY CASE review_status WHEN 'pending' THEN 0 ELSE 1 END,updated_at DESC LIMIT $2`,
      [includeArchived===true,safeLimit]
    );
    return rows.map(mapGoal);
  });
}

export async function reviewGrowthGoal({verifiedIdentity,goalId,decision}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(goalId||"")) throw new Error("invalid_growth_goal_id");
  if(!["confirm","reject"].includes(decision)) throw new Error("invalid_growth_goal_decision");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking"]);
    validateGrowthConsent(consents);
    const {rows}=await db.query(
      `UPDATE ro.growth_goals SET review_status=$2,status=$3,updated_at=now()
       WHERE id=$1 AND user_id=ro.current_user_id() AND review_status='pending'
       RETURNING *`,
      [goalId,decision==="confirm"?"confirmed":"rejected",decision==="confirm"?"active":"rejected"]
    );
    if(!rows.length) throw new Error("growth_goal_not_found");
    return mapGoal(rows[0]);
  });
}

export async function updateGrowthGoal({verifiedIdentity,goalId,status}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(goalId||"")) throw new Error("invalid_growth_goal_id");
  if(!["active","paused","completed","archived"].includes(status)) throw new Error("invalid_growth_goal_status");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking"]);
    validateGrowthConsent(consents);
    const {rows}=await db.query(
      `UPDATE ro.growth_goals SET status=$2,completed_at=CASE WHEN $2='completed' THEN COALESCE(completed_at,now()) ELSE NULL END,updated_at=now()
       WHERE id=$1 AND user_id=ro.current_user_id() AND review_status='confirmed' RETURNING *`,
      [goalId,status]
    );
    if(!rows.length) throw new Error("growth_goal_not_found");
    return mapGoal(rows[0]);
  });
}

export async function deleteGrowthGoal({verifiedIdentity,goalId}) {
  validateIdentity(verifiedIdentity);
  if(!UUID.test(goalId||"")) throw new Error("invalid_growth_goal_id");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const result=await db.query("DELETE FROM ro.growth_goals WHERE id=$1 AND user_id=ro.current_user_id()",[goalId]);
    if(!result.rowCount) throw new Error("growth_goal_not_found");
    return {deleted:true,id:goalId};
  });
}

export async function createGrowthCheckin({verifiedIdentity,goalId=null,note,moodLabel=null}) {
  validateIdentity(verifiedIdentity);
  const safeNote=requiredText(note,"growth_checkin_note_required",3000);
  if(goalId!==null && !UUID.test(goalId)) throw new Error("invalid_growth_goal_id");
  if(moodLabel!==null && !MOODS.has(moodLabel)) throw new Error("invalid_growth_mood");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking"]);
    validateGrowthConsent(consents);
    if(goalId){
      const owned=await db.query("SELECT id FROM ro.growth_goals WHERE id=$1 AND user_id=ro.current_user_id() AND status='active' AND review_status='confirmed'",[goalId]);
      if(!owned.rowCount) throw new Error("growth_goal_not_found");
    }
    const encrypted=encryptSensitiveText(safeNote);
    const {rows}=await db.query(
      `INSERT INTO ro.growth_checkins(user_id,goal_id,note_ciphertext,encryption_key_version,mood_label)
       VALUES(ro.current_user_id(),$1,$2,$3,$4) RETURNING *`,
      [goalId,encrypted.ciphertext,encrypted.keyVersion,moodLabel]
    );
    return mapCheckin(rows[0]);
  });
}

export async function listGrowthCheckins({verifiedIdentity,goalId=null,limit=30}) {
  validateIdentity(verifiedIdentity);
  if(goalId!==null && !UUID.test(goalId)) throw new Error("invalid_growth_goal_id");
  const n=Number(limit),safeLimit=Number.isInteger(n)?Math.max(1,Math.min(50,n)):30;
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["growth_tracking"]);
    validateGrowthConsent(consents);
    const {rows}=await db.query(
      `SELECT * FROM ro.growth_checkins WHERE user_id=ro.current_user_id() AND ($1::uuid IS NULL OR goal_id=$1)
       ORDER BY created_at DESC LIMIT $2`,
      [goalId,safeLimit]
    );
    return rows.map(mapCheckin);
  });
}
