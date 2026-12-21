import {withIdentityTransaction} from "./client.mjs";
import {getCurrentConsents} from "./consent_repository.mjs";
import {decryptSensitiveText} from "../../../db/crypto.mjs";

const CHANNELS=new Set(["web","app","telegram","voice","api"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RELATIONS=new Set(["related_to","supports","contrasts_with","evolves_from","about_goal"]);
function validateIdentity(identity){
 if(!identity||typeof identity.provider!=="string"||typeof identity.subject!=="string"||!CHANNELS.has(identity.channel))throw new Error("verified_identity_required");
}
async function requireGraphConsent(db){
 const consents=await getCurrentConsents(db,["memory_storage","personalization"]);
 if(consents.memory_storage!==true)throw new Error("memory_storage_consent_required");
 if(consents.personalization!==true)throw new Error("personalization_consent_required");
}
export async function getMemoryGraph({verifiedIdentity,nodeLimit=100,edgeLimit=200}){
 validateIdentity(verifiedIdentity);
 const nodesN=Number(nodeLimit),edgesN=Number(edgeLimit);
 const safeNodes=Number.isInteger(nodesN)?Math.max(1,Math.min(100,nodesN)):100;
 const safeEdges=Number.isInteger(edgesN)?Math.max(1,Math.min(200,edgesN)):200;
 return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
  await requireGraphConsent(db);
  const {rows:nodes}=await db.query(
   `SELECT id,kind,content_ciphertext,encryption_key_version,provenance,confidence,updated_at
    FROM ro.memory_items
    WHERE user_id=ro.current_user_id() AND status='active' AND review_status='confirmed' AND sensitivity='normal'
    ORDER BY updated_at DESC LIMIT $1`,[safeNodes]);
  const ids=nodes.map(row=>row.id);
  if(!ids.length)return {nodes:[],edges:[]};
  const {rows:edges}=await db.query(
   `SELECT id,source_memory_id,target_memory_id,relation_type,created_at
    FROM ro.memory_links
    WHERE user_id=ro.current_user_id() AND source_memory_id=ANY($1::uuid[]) AND target_memory_id=ANY($1::uuid[])
    ORDER BY created_at DESC LIMIT $2`,[ids,safeEdges]);
  return {
   nodes:nodes.map(row=>({id:row.id,kind:row.kind,content:decryptSensitiveText(row.content_ciphertext,row.encryption_key_version),provenance:row.provenance,confidence:row.confidence===null?null:Number(row.confidence),updatedAt:row.updated_at})),
   edges:edges.map(row=>({id:row.id,source:row.source_memory_id,target:row.target_memory_id,relation:row.relation_type,createdAt:row.created_at}))
  };
 });
}
export async function createMemoryLink({verifiedIdentity,sourceMemoryId,targetMemoryId,relationType}){
 validateIdentity(verifiedIdentity);
 if(!UUID.test(sourceMemoryId||"")||!UUID.test(targetMemoryId||""))throw new Error("invalid_memory_id");
 if(sourceMemoryId===targetMemoryId)throw new Error("memory_link_self_reference");
 if(!RELATIONS.has(relationType))throw new Error("invalid_memory_relation");
 return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
  await requireGraphConsent(db);
  const {rows}=await db.query(
   `SELECT id FROM ro.memory_items WHERE user_id=ro.current_user_id() AND id=ANY($1::uuid[])
    AND status='active' AND review_status='confirmed' AND sensitivity='normal'`,
   [[sourceMemoryId,targetMemoryId]]);
  if(rows.length!==2)throw new Error("confirmed_memory_required");
  const result=await db.query(
   `INSERT INTO ro.memory_links(user_id,source_memory_id,target_memory_id,relation_type)
    VALUES(ro.current_user_id(),$1,$2,$3)
    ON CONFLICT(user_id,source_memory_id,target_memory_id,relation_type) DO UPDATE SET relation_type=EXCLUDED.relation_type
    RETURNING id,source_memory_id,target_memory_id,relation_type,created_at`,
   [sourceMemoryId,targetMemoryId,relationType]);
  const row=result.rows[0];
  return {id:row.id,source:row.source_memory_id,target:row.target_memory_id,relation:row.relation_type,createdAt:row.created_at};
 });
}
export async function deleteMemoryLink({verifiedIdentity,linkId}){
 validateIdentity(verifiedIdentity);
 if(!UUID.test(linkId||""))throw new Error("invalid_memory_link_id");
 return withIdentityTransaction(verifiedIdentity.provider,verifiedIdentity.subject,async db=>{
  await requireGraphConsent(db);
  const result=await db.query("DELETE FROM ro.memory_links WHERE id=$1 AND user_id=ro.current_user_id()",[linkId]);
  if(!result.rowCount)throw new Error("memory_link_not_found");
  return {deleted:true,id:linkId};
 });
}
