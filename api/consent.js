/** Signed-identity consent ledger API. Browsers never submit user IDs. */
import {isOriginAllowed} from "../ro-live/server/request_guard.mjs";
import {verifyIdentityAssertion} from "../ro-live/server/identity_assertion.mjs";
import {checkChatRateLimit} from "../ro-live/server/rate_limit.mjs";
import {getConsentSnapshot,recordIdentityConsent} from "../ro-live/server/db/consent_repository.mjs";
function json(res,status,payload){return res.status(status).json(payload);}
function parseBody(req){if(typeof req.body==="string")return JSON.parse(req.body||"{}");return req.body||{};}
function cors(req,res){
 const origin=req.headers?.origin,allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS||"");
 if(allowed&&origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
 res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type, X-RO-Identity, X-RO-Signature");
 res.setHeader("Cache-Control","no-store");return allowed;
}
export default async function handler(req,res){
 if(!cors(req,res))return json(res,403,{error:"origin_not_allowed"});
 if(req.method==="OPTIONS")return res.status(204).end();
 if(!["GET","POST"].includes(req.method))return json(res,405,{error:"method_not_allowed"});
 let identity;
 try{identity=verifyIdentityAssertion(req);}catch(error){
  const unavailable=error.message==="internal_identity_secret_not_configured";
  return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
 }
 try{
  const rate=await checkChatRateLimit("consent:"+identity.provider+":"+identity.subject);
  if(!rate.allowed)return json(res,429,{error:"consent_rate_limited"});
  if(req.method==="GET")return json(res,200,{items:await getConsentSnapshot({verifiedIdentity:identity})});
  const body=parseBody(req);
  if(!body||typeof body!=="object"||Array.isArray(body))return json(res,400,{error:"invalid_body"});
  const item=await recordIdentityConsent({
   verifiedIdentity:identity,purpose:body.purpose,policyVersion:body.policyVersion,granted:body.granted
  });
  return json(res,201,{item});
 }catch(error){
  const known=new Map([
   ["verified_identity_required",401],["invalid_consent_purpose",400],
   ["policy_version_required",400],["consent_decision_required",400]
  ]);
  const status=known.get(error?.message);
  if(status)return json(res,status,{error:error.message});
  if(error instanceof SyntaxError)return json(res,400,{error:"invalid_json"});
  console.error("[ro-consent] request failed",{name:error?.name||"Error"});
  return json(res,503,{error:"consent_service_unavailable"});
 }
}
