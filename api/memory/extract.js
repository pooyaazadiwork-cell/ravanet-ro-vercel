/**
 * Explicit, on-demand memory extraction. Never called by the chat hot path.
 * Every result is a pending proposal and requires a separate user confirmation.
 */
import { isOriginAllowed } from "../ro-live/server/request_guard.mjs";
import { verifyIdentityAssertion } from "../ro-live/server/identity_assertion.mjs";
import { checkChatRateLimit } from "../ro-live/server/rate_limit.mjs";
import { createChatCompletion } from "../ro-live/server/llm/client.mjs";
import { buildMemoryExtractionMessages, parseMemoryExtraction, detectMemoryDuplicate } from "../ro-live/server/memory_extractor.mjs";
import { getMemoryExtractionContext, listMemoryItems, createMemoryCandidate } from "../ro-live/server/db/memory_repository.mjs";

function json(res,status,payload){ return res.status(status).json(payload); }
function cors(req,res){
  const origin=req.headers?.origin;
  const allowed=isOriginAllowed(origin,req.headers?.host,process.env.RO_ALLOWED_ORIGINS || "");
  if(allowed && origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");}
  res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type, X-RO-Identity, X-RO-Signature");
  res.setHeader("Cache-Control","no-store");
  return allowed;
}
function parseBody(req){
  if(typeof req.body==="string") return JSON.parse(req.body || "{}");
  return req.body || {};
}

export default async function handler(req,res){
  if(!cors(req,res)) return json(res,403,{error:"origin_not_allowed"});
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="POST") return json(res,405,{error:"method_not_allowed"});

  let identity;
  try { identity=verifyIdentityAssertion(req); }
  catch(error){
    const unavailable=error.message==="internal_identity_secret_not_configured";
    return json(res,unavailable?503:401,{error:unavailable?"identity_gateway_not_configured":"identity_verification_failed"});
  }

  try{
    const rate=await checkChatRateLimit("memory-extract:"+identity.provider+":"+identity.subject);
    if(!rate.allowed) return json(res,429,{error:"memory_rate_limited"});
    const body=parseBody(req);
    if(!body || typeof body!=="object" || Array.isArray(body)) return json(res,400,{error:"invalid_body"});
    if(body.explicitRequest!==true) return json(res,400,{error:"explicit_user_request_required"});
    if(typeof body.conversationId!=="string" || !identity.conversationId || body.conversationId!==identity.conversationId) return json(res,400,{error:"signed_conversation_id_required"});

    const messages=await getMemoryExtractionContext({
      verifiedIdentity:identity,conversationId:body.conversationId,limit:24
    });
    if(messages.length<2) return json(res,200,{proposals:[],skipped:0,reason:"not_enough_context"});

    const llm=await createChatCompletion({
      messages:buildMemoryExtractionMessages(messages),
      maxTokens:900
    });
    const candidates=parseMemoryExtraction(llm.content,messages);
    const existing=await listMemoryItems({verifiedIdentity:identity,includeRejected:false,limit:50});
    const proposals=[];
    let skipped=0;
    for(const candidate of candidates){
      const duplicate=detectMemoryDuplicate(candidate,existing);
      if(duplicate.type==="duplicate"){skipped++;continue;}
      const item=await createMemoryCandidate({
        verifiedIdentity:identity,input:candidate,
        policyVersion:process.env.RO_MEMORY_POLICY_VERSION || "memory-v1"
      });
      proposals.push({
        id:item.id,kind:item.kind,content:item.content,provenance:item.provenance,
        reviewStatus:item.reviewStatus,confidence:item.confidence,
        possibleConflict:duplicate.type==="possible_conflict",
        conflictingMemoryId:duplicate.type==="possible_conflict"?duplicate.memoryId:null
      });
    }
    return json(res,200,{proposals,skipped,requiresUserReview:true});
  }catch(error){
    const known=new Map([
      ["memory_storage_consent_required",403],
      ["invalid_conversation_id",400],
      ["conversation_not_found",404],
      ["memory_extraction_context_invalid",400],
      ["memory_extraction_no_user_messages",400],
      ["memory_extraction_json_invalid",502],
      ["memory_extraction_response_invalid",502],
      ["memory_extraction_schema_invalid",502],
      ["llm_not_configured",503],
      ["llm_timeout",504],
      ["llm_upstream_error",502],
      ["llm_upstream_unavailable",502]
    ]);
    const status=known.get(error?.message);
    if(status) return json(res,status,{error:error.message});
    console.error("[ro-memory-extract] request failed",{name:error?.name || "Error"});
    return json(res,503,{error:"memory_extraction_unavailable"});
  }
}
