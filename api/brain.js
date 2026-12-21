/** User-controlled Second Brain graph; no autonomous psychological inference. */
import {isOriginAllowed} from "../ro-live/server/request_guard.mjs";
import {verifyIdentityAssertion} from "../ro-live/server/identity_assertion.mjs";
import {checkChatRateLimit} from "../ro-live/server/rate_limit.mjs";
import {getMemoryGraph,createMemoryLink,deleteMemoryLink} from "../ro-live/server/db/memory_graph_repository.mjs";
function json(res,status,payload){return res.status(status).json(payload);}
function parseBody(req){if(typeof req.body==="string")return JSON.parse(req.body||"{}");return req.body||{};}
function cors(req,res){
 const origin=req.headers?.origin,allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS||"");
 if(allowed&&origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
 res.setHeader("Access-Control-Allow-Methods","GET, POST, DELETE, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type, X-RO-Identity, X-RO-Signature");
 res.setHeader("Cache-Control","no-store");return allowed;
}
export default async function handler(req,res){
 if(!cors(req,res))return json(res,403,{error:"origin_not_allowed"});
 if(req.method==="OPTIONS")return res.status(204).end();
 if(!["GET","POST","DELETE"].includes(req.method))return json(res,405,{error:"method_not_allowed"});
 let identity;
 try{identity=verifyIdentityAssertion(req);}catch(error){
  const unavailable=error.message==="internal_identity_secret_not_configured";
  return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
 }
 try{
  const rate=await checkChatRateLimit("brain:"+identity.provider+":"+identity.subject);
  if(!rate.allowed)return json(res,429,{error:"brain_rate_limited"});
  if(req.method==="GET")return json(res,200,await getMemoryGraph({verifiedIdentity:identity,nodeLimit:req.query?.nodeLimit,edgeLimit:req.query?.edgeLimit}));
  const body=req.method==="DELETE"?{}:parseBody(req);
  if(!body||typeof body!=="object"||Array.isArray(body))return json(res,400,{error:"invalid_body"});
  if(req.method==="POST")return json(res,201,{item:await createMemoryLink({verifiedIdentity:identity,sourceMemoryId:body.sourceMemoryId,targetMemoryId:body.targetMemoryId,relationType:body.relationType})});
  const linkId=String(req.query?.id||"");
  return json(res,200,await deleteMemoryLink({verifiedIdentity:identity,linkId}));
 }catch(error){
  const known=new Map([
   ["memory_storage_consent_required",403],["personalization_consent_required",403],
   ["invalid_memory_id",400],["memory_link_self_reference",400],["invalid_memory_relation",400],
   ["confirmed_memory_required",409],["invalid_memory_link_id",400],["memory_link_not_found",404],
   ["verified_identity_required",401]
  ]);
  const status=known.get(error?.message);
  if(status)return json(res,status,{error:error.message});
  console.error("[ro-brain] request failed",{name:error?.name||"Error"});
  return json(res,503,{error:"brain_service_unavailable"});
 }
}
