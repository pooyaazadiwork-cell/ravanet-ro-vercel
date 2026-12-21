/** Private, consent-gated Growth Engine API. No clinical scoring or autonomous goal creation. */
import { isOriginAllowed } from "../ro-live/server/request_guard.mjs";
import { verifyIdentityAssertion } from "../ro-live/server/identity_assertion.mjs";
import { checkChatRateLimit } from "../ro-live/server/rate_limit.mjs";
import {
  createGrowthGoal,listGrowthGoals,reviewGrowthGoal,updateGrowthGoal,deleteGrowthGoal,
  createGrowthCheckin,listGrowthCheckins
} from "../ro-live/server/db/growth_repository.mjs";

function json(res,status,payload){return res.status(status).json(payload);}
function parseBody(req){
  if(typeof req.body==="string") return JSON.parse(req.body||"{}");
  return req.body||{};
}
function cors(req,res){
  const origin=req.headers?.origin;
  const allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS||"");
  if(allowed&&origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
  res.setHeader("Access-Control-Allow-Methods","GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type, X-RO-Identity, X-RO-Signature");
  res.setHeader("Cache-Control","no-store");
  return allowed;
}
export default async function handler(req,res){
  if(!cors(req,res)) return json(res,403,{error:"origin_not_allowed"});
  if(req.method==="OPTIONS") return res.status(204).end();
  if(!["GET","POST","PATCH","DELETE"].includes(req.method)) return json(res,405,{error:"method_not_allowed"});
  let identity;
  try{identity=verifyIdentityAssertion(req);}
  catch(error){
    const unavailable=error.message==="internal_identity_secret_not_configured";
    return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
  }
  try{
    const rate=await checkChatRateLimit("growth:"+identity.provider+":"+identity.subject);
    if(!rate.allowed) return json(res,429,{error:"growth_rate_limited"});
    const body=req.method==="GET"?{}:parseBody(req);
    if(!body||typeof body!=="object"||Array.isArray(body)) return json(res,400,{error:"invalid_body"});
    if(req.method==="GET"){
      if(req.query?.resource==="checkins"){
        const items=await listGrowthCheckins({verifiedIdentity:identity,goalId:req.query?.goalId||null,limit:req.query?.limit});
        return json(res,200,{items});
      }
      const items=await listGrowthGoals({verifiedIdentity:identity,includeArchived:req.query?.includeArchived==="true",limit:req.query?.limit});
      return json(res,200,{items});
    }
    if(req.method==="POST"){
      if(body.resource==="checkin"){
        const item=await createGrowthCheckin({verifiedIdentity:identity,goalId:body.goalId||null,note:body.note,moodLabel:body.moodLabel??null});
        return json(res,201,{item});
      }
      const item=await createGrowthGoal({verifiedIdentity:identity,title:body.title,details:body.details??null,targetDate:body.targetDate??null,origin:"user_stated"});
      return json(res,201,{item});
    }
    const goalId=String(body.id||req.query?.id||"");
    if(req.method==="DELETE") return json(res,200,await deleteGrowthGoal({verifiedIdentity:identity,goalId}));
    if(body.action==="confirm"||body.action==="reject"){
      const item=await reviewGrowthGoal({verifiedIdentity:identity,goalId,decision:body.action});
      return json(res,200,{item});
    }
    if(body.action==="status"){
      const item=await updateGrowthGoal({verifiedIdentity:identity,goalId,status:body.status});
      return json(res,200,{item});
    }
    return json(res,400,{error:"growth_action_required"});
  }catch(error){
    const known=new Map([
      ["growth_tracking_consent_required",403],["personalization_consent_required",403],
      ["growth_goal_title_required",400],["growth_goal_details_invalid",400],
      ["invalid_growth_goal_origin",400],["invalid_growth_target_date",400],
      ["invalid_growth_goal_id",400],["invalid_growth_goal_decision",400],
      ["invalid_growth_goal_status",400],["growth_goal_not_found",404],
      ["growth_checkin_note_required",400],["invalid_growth_mood",400]
    ]);
    const status=known.get(error?.message);
    if(status) return json(res,status,{error:error.message});
    console.error("[ro-growth] request failed",{name:error?.name||"Error"});
    return json(res,503,{error:"growth_service_unavailable"});
  }
}
