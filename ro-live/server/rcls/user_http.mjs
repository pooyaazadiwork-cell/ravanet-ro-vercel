import { PURPOSES } from "./consent.mjs";
import { hashUserReference } from "./identity.mjs";

function json(res,status,payload) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}
async function readBody(req) {
  const chunks=[]; let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>32_000) throw new Error("request_body_too_large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw new Error("invalid_json_body"); }
}
function resolveDefaultSubject(req) {
  const auth=req?.auth;
  if(!auth || typeof auth!=="object") return null;
  return {tenantId:String(auth.tenantId || ""),subjectId:String(auth.subjectId || auth.userId || "")};
}

export function createRclsUserHandler({
  consentService,service,trainingService,tenantId,identitySecret=process.env.RCLS_IDENTITY_HMAC_KEY,
  policyVersion="rcls-consent-v1",resolveAuthenticatedSubject=resolveDefaultSubject,
}) {
  if(!consentService || !service || !tenantId) throw new TypeError("rcls_user_handler_dependencies_required");
  if(!String(policyVersion).trim()) throw new TypeError("rcls_consent_policy_version_required");
  return async function handleUser(req,res) {
    const url=new URL(req.url,"http://localhost");
    if(!["/api/rcls/consent","/api/rcls/capture","/api/rcls/training-example"].includes(url.pathname)) return false;
    let subject;
    try { subject=await resolveAuthenticatedSubject(req); }
    catch { subject=null; }
    if(!subject || !String(subject.subjectId || "").trim() || String(subject.tenantId)!==String(tenantId)) {
      json(res,401,{error:"authenticated_subject_required"}); return true;
    }
    try {
      if(req.method==="GET" && url.pathname==="/api/rcls/consent") {
        const items=await consentService.status({tenantId,authenticatedSubjectId:subject.subjectId});
        json(res,200,{items}); return true;
      }
      if(req.method==="POST" && url.pathname==="/api/rcls/consent") {
        const body=await readBody(req);
        if(!PURPOSES.includes(body.purpose) || typeof body.granted!=="boolean") {
          json(res,400,{error:"invalid_consent_request"}); return true;
        }
        const result=await consentService.record({
          tenantId,authenticatedSubjectId:subject.subjectId,
          purpose:body.purpose,granted:body.granted,policyVersion,
        });
        json(res,201,{ok:true,consent:result}); return true;
      }
      if(req.method==="POST" && url.pathname==="/api/rcls/capture") {
        const body=await readBody(req);
        if(!Array.isArray(body.messages) || body.messages.length>40) {
          json(res,400,{error:"messages_array_required"}); return true;
        }
        const result=await service.captureForSubject({
          tenantId,authenticatedSubjectId:subject.subjectId,
          event:{messages:body.messages},
        });
        json(res,result.accepted?202:200,result); return true;
      }
      if(req.method==="POST" && url.pathname==="/api/rcls/training-example") {
        if(!trainingService) { json(res,503,{error:"training_examples_unavailable"}); return true; }
        const body=await readBody(req);
        if(typeof body.input!=="string" || typeof body.output!=="string" ||
           body.input.length>6000 || body.output.length>6000) {
          json(res,400,{error:"training_example_input_output_required"}); return true;
        }
        const userRefHash=hashUserReference({tenantId,subjectId:subject.subjectId,secret:identitySecret});
        const result=await trainingService.submitCuratedExample({
          tenantId,userRefHash,input:body.input,output:body.output,sourceRef:body.sourceRef || "user_submitted",
        });
        json(res,result.accepted?202:200,result); return true;
      }
      json(res,405,{error:"method_not_allowed"}); return true;
    } catch(error) {
      const status=error?.code==="RCLS_CONSENT_REQUIRED"?409
        :String(error?.message || "").includes("request_body_too_large")?413:400;
      json(res,status,{error:String(error?.message || "rcls_request_failed").slice(0,160)});
      return true;
    }
  };
}
