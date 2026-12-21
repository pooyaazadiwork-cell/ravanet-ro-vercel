/** Consent-gated guided journey API. It does not diagnose or provide clinical treatment. */
import {isOriginAllowed} from "../ro-live/server/request_guard.mjs";
import {verifyIdentityAssertion} from "../ro-live/server/identity_assertion.mjs";
import {checkChatRateLimit} from "../ro-live/server/rate_limit.mjs";
import {listJourneyCatalog,startJourney,listUserJourneys,updateJourneyStatus,recordJourneyEvent,listJourneyEvents} from "../ro-live/server/db/journey_repository.mjs";
function json(res,status,payload){return res.status(status).json(payload);}
function parseBody(req){if(typeof req.body==="string")return JSON.parse(req.body||"{}");return req.body||{};}
function cors(req,res){
 const origin=req.headers?.origin,allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS||"");
 if(allowed&&origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
 res.setHeader("Access-Control-Allow-Methods","GET, POST, PATCH, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type, X-RO-Identity, X-RO-Signature");
 res.setHeader("Cache-Control","no-store");return allowed;
}
export default async function handler(req,res){
 if(!cors(req,res))return json(res,403,{error:"origin_not_allowed"});
 if(req.method==="OPTIONS")return res.status(204).end();
 if(!["GET","POST","PATCH"].includes(req.method))return json(res,405,{error:"method_not_allowed"});
 let identity;
 try{identity=verifyIdentityAssertion(req);}catch(error){
  const unavailable=error.message==="internal_identity_secret_not_configured";
  return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
 }
 try{
  const rate=await checkChatRateLimit("journey:"+identity.provider+":"+identity.subject);
  if(!rate.allowed)return json(res,429,{error:"journey_rate_limited"});
  const body=req.method==="GET"?{}:parseBody(req);
  if(!body||typeof body!=="object"||Array.isArray(body))return json(res,400,{error:"invalid_body"});
  if(req.method==="GET"){
   if(req.query?.resource==="events"){
    const items=await listJourneyEvents({verifiedIdentity:identity,journeyId:req.query?.journeyId,limit:req.query?.limit});
    return json(res,200,{items});
   }
   if(req.query?.resource==="catalog")return json(res,200,{items:listJourneyCatalog()});
   const items=await listUserJourneys({verifiedIdentity:identity,includeCompleted:req.query?.includeCompleted!=="false"});
   return json(res,200,{items});
  }
  if(req.method==="POST"){
   if(body.action==="start")return json(res,201,{item:await startJourney({verifiedIdentity:identity,journeyKey:body.journeyKey})});
   if(body.action==="event")return json(res,201,await recordJourneyEvent({verifiedIdentity:identity,journeyId:body.journeyId,stepKey:body.stepKey,eventType:body.eventType,reflection:body.reflection??null}));
   return json(res,400,{error:"journey_action_required"});
  }
  if(body.action==="status")return json(res,200,{item:await updateJourneyStatus({verifiedIdentity:identity,journeyId:body.journeyId,status:body.status})});
  return json(res,400,{error:"journey_action_required"});
 }catch(error){
  const known=new Map([
   ["journey_tracking_consent_required",403],["journey_not_found",404],["journey_step_not_found",404],
   ["invalid_journey_id",400],["invalid_journey_status",400],["journey_not_active",409],
   ["invalid_journey_event",400],["journey_reflection_required",400],["invalid_journey_reflection",400],
   ["journey_step_out_of_order",409],["verified_identity_required",401]
  ]);
  const status=known.get(error?.message);
  if(status)return json(res,status,{error:error.message});
  console.error("[ro-journey] request failed",{name:error?.name||"Error"});
  return json(res,503,{error:"journey_service_unavailable"});
 }
}
