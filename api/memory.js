/**
 * Private memory management endpoint.
 * All requests require a short-lived identity assertion signed by a trusted server adapter.
 */
import { isOriginAllowed } from "../ro-live/server/request_guard.mjs";
import { verifyIdentityAssertion } from "../ro-live/server/identity_assertion.mjs";
import { checkChatRateLimit } from "../ro-live/server/rate_limit.mjs";
import {
  createMemoryCandidate, listMemoryItems, reviewMemoryItem,
  updateMemoryItem, deleteMemoryItem
} from "../ro-live/server/db/memory_repository.mjs";

function json(res,status,payload){ return res.status(status).json(payload); }
function parseBody(req){
  if(typeof req.body==="string") return JSON.parse(req.body || "{}");
  return req.body || {};
}
function cors(req,res){
  const origin=req.headers?.origin;
  const allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS || "");
  if(allowed && origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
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
  try { identity=verifyIdentityAssertion(req); }
  catch(error){
    const unavailable=error.message==="internal_identity_secret_not_configured";
    return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
  }

  try {
    const rate=await checkChatRateLimit("memory:"+identity.provider+":"+identity.subject);
    if(!rate.allowed) return json(res,429,{error:"memory_rate_limited"});
    if(req.method==="GET"){
      const items=await listMemoryItems({
        verifiedIdentity:identity,
        includeRejected:req.query?.includeRejected==="true",
        limit:req.query?.limit
      });
      return json(res,200,{items});
    }
    const body=parseBody(req);
    if(!body || typeof body!=="object" || Array.isArray(body)) return json(res,400,{error:"invalid_body"});
    if(req.method==="POST"){
      const item=await createMemoryCandidate({
        verifiedIdentity:identity,input:body,
        policyVersion:process.env.RO_MEMORY_POLICY_VERSION || "memory-v1"
      });
      return json(res,201,{item});
    }
    const memoryId=String(body.id || req.query?.id || "");
    if(req.method==="DELETE"){
      return json(res,200,await deleteMemoryItem({verifiedIdentity:identity,memoryId}));
    }
    if(body.action==="confirm" || body.action==="reject"){
      const item=await reviewMemoryItem({verifiedIdentity:identity,memoryId,decision:body.action});
      return json(res,200,{item});
    }
    if(body.action==="edit"){
      const item=await updateMemoryItem({
        verifiedIdentity:identity,memoryId,content:body.content,kind:body.kind
      });
      return json(res,200,{item});
    }
    return json(res,400,{error:"memory_action_required"});
  } catch(error){
    const known=new Map([
      ["memory_storage_consent_required",403],
      ["memory_source_not_found",404],
      ["memory_not_found",404],
      ["invalid_memory_id",400],
      ["invalid_memory_kind",400],
      ["invalid_memory_provenance",400],
      ["memory_sensitivity_blocked",400],
      ["memory_content_required",400],
      ["memory_policy_version_required",400],
      ["invalid_memory_review_decision",400],
      ["invalid_memory_source_message",400],
      ["invalid_memory_confidence",400]
    ]);
    const status=known.get(error?.message);
    if(status) return json(res,status,{error:error.message});
    console.error("[ro-memory] request failed",{name:error?.name || "Error"});
    return json(res,503,{error:"memory_service_unavailable"});
  }
}
