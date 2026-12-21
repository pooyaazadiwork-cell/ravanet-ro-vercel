import { withIdentityTransaction } from "./client.mjs";
import { getCurrentConsents } from "./consent_repository.mjs";
import { encryptSensitiveText,decryptSensitiveText } from "../../../db/crypto.mjs";
import { JOURNEY_CATALOG,getJourneyDefinition } from "../journey_catalog.mjs";

const CHANNELS=new Set(["web","app","telegram","voice","api"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validateIdentity(identity){
  if(!identity||typeof identity.provider!=="string"||typeof identity.subject!=="string"||!CHANNELS.has(identity.channel)) throw new Error("verified_identity_required");
}
function validateConsent(consents){
  if(consents?.journey_tracking!==true) throw new Error("journey_tracking_consent_required");
}
function mapJourney(row){
  return {id:row.id,key:row.journey_key,status:row.status,currentStepKey:row.current_step_key,startedAt:row.started_at,updatedAt:row.updated_at,completedAt:row.completed_at};
}
export function listJourneyCatalog(){return JOURNEY_CATALOG.map(({key,title,description,estimatedMinutes,steps})=>({key,title,description,estimatedMinutes,steps:steps.map(({key,title,prompt,estimatedMinutes})=>({key,title,prompt,estimatedMinutes}))}));}

export async function startJourney({verifiedIdentity,journeyKey}){
  validateIdentity(verifiedIdentity);
  const definition=getJourneyDefinition(journeyKey);
  if(!definition) throw new Error("journey_not_found");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["journey_tracking"]);validateConsent(consents);
    await db.query(
      `INSERT INTO ro.user_journeys(user_id,journey_key,current_step_key)
       VALUES(ro.current_user_id(),$1,$2) ON CONFLICT(user_id,journey_key) DO NOTHING`,
      [journeyKey,definition.steps[0].key]
    );
    const {rows}=await db.query("SELECT * FROM ro.user_journeys WHERE user_id=ro.current_user_id() AND journey_key=$1",[journeyKey]);
    return mapJourney(rows[0]);
  });
}

export async function listUserJourneys({verifiedIdentity,includeCompleted=true}){
  validateIdentity(verifiedIdentity);
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const {rows}=await db.query(
      "SELECT * FROM ro.user_journeys WHERE user_id=ro.current_user_id() AND ($1::boolean OR status<>'completed') ORDER BY updated_at DESC",
      [includeCompleted===true]
    );
    return rows.map(mapJourney);
  });
}

export async function updateJourneyStatus({verifiedIdentity,journeyId,status}){
  validateIdentity(verifiedIdentity);
  if(!UUID.test(journeyId||"")) throw new Error("invalid_journey_id");
  if(!["active","paused","abandoned"].includes(status)) throw new Error("invalid_journey_status");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["journey_tracking"]);validateConsent(consents);
    const {rows}=await db.query(
      "UPDATE ro.user_journeys SET status=$2,updated_at=now() WHERE id=$1 AND user_id=ro.current_user_id() AND status<>'completed' RETURNING *",
      [journeyId,status]
    );
    if(!rows.length) throw new Error("journey_not_found");
    return mapJourney(rows[0]);
  });
}

export async function recordJourneyEvent({verifiedIdentity,journeyId,stepKey,eventType,reflection=null}){
  validateIdentity(verifiedIdentity);
  if(!UUID.test(journeyId||"")) throw new Error("invalid_journey_id");
  if(!["step_completed","step_skipped","reflection_saved"].includes(eventType)) throw new Error("invalid_journey_event");
  if(eventType==="reflection_saved"&&(typeof reflection!=="string"||!reflection.trim()||reflection.length>3000)) throw new Error("journey_reflection_required");
  if(eventType!=="reflection_saved"&&reflection!==null) throw new Error("invalid_journey_reflection");
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const consents=await getCurrentConsents(db,["journey_tracking"]);validateConsent(consents);
    const {rows}=await db.query("SELECT * FROM ro.user_journeys WHERE id=$1 AND user_id=ro.current_user_id() FOR UPDATE",[journeyId]);
    if(!rows.length) throw new Error("journey_not_found");
    const journey=rows[0],definition=getJourneyDefinition(journey.journey_key);
    if(journey.status!=="active") throw new Error("journey_not_active");
    const step=definition.steps.find(item=>item.key===stepKey);
    if(!step) throw new Error("journey_step_not_found");
    if(stepKey!==journey.current_step_key) throw new Error("journey_step_out_of_order");
    let encrypted=null;
    if(eventType==="reflection_saved") encrypted=encryptSensitiveText(reflection.trim());
    await db.query(
      "INSERT INTO ro.journey_events(user_id,journey_id,step_key,event_type,reflection_ciphertext,encryption_key_version) VALUES(ro.current_user_id(),$1,$2,$3,$4,$5)",
      [journeyId,stepKey,eventType,encrypted?.ciphertext||null,encrypted?.keyVersion||null]
    );
    if(eventType!=="reflection_saved"){
      const index=definition.steps.findIndex(item=>item.key===stepKey),next=definition.steps[index+1];
      const completed=!next;
      const updated=await db.query(
        "UPDATE ro.user_journeys SET current_step_key=$2,status=$3,completed_at=CASE WHEN $3='completed' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1 AND user_id=ro.current_user_id() RETURNING *",
        [journeyId,next?.key||stepKey,completed?"completed":"active"]
      );
      return {journey:mapJourney(updated.rows[0]),eventRecorded:true};
    }
    return {journey:mapJourney(journey),eventRecorded:true};
  });
}

export async function listJourneyEvents({verifiedIdentity,journeyId,limit=50}){
  validateIdentity(verifiedIdentity);
  if(!UUID.test(journeyId||"")) throw new Error("invalid_journey_id");
  const n=Number(limit),safeLimit=Number.isInteger(n)?Math.max(1,Math.min(100,n)):50;
  return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
    const {rows}=await db.query(
      "SELECT id,step_key,event_type,reflection_ciphertext,encryption_key_version,created_at FROM ro.journey_events WHERE user_id=ro.current_user_id() AND journey_id=$1 ORDER BY created_at DESC LIMIT $2",
      [journeyId,safeLimit]
    );
    return rows.map(row=>({id:row.id,stepKey:row.step_key,eventType:row.event_type,reflection:row.reflection_ciphertext?decryptSensitiveText(row.reflection_ciphertext,row.encryption_key_version):null,createdAt:row.created_at}));
  });
}
