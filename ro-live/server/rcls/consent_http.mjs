import { PURPOSES } from "./consent.mjs";
import { hashUserReference } from "./identity.mjs";

async function readJson(req) {
  let raw;
  if(req.rawBody!==undefined) raw=Buffer.from(req.rawBody);
  else {
    const chunks=[]; let size=0;
    for await (const chunk of req) {
      size+=chunk.length;
      if(size>32_000) throw new Error("request_body_too_large");
      chunks.push(chunk);
    }
    raw=Buffer.concat(chunks);req.rawBody=raw;
  }
  try { return JSON.parse(raw.toString("utf8") || "{}"); }
  catch { throw new Error("invalid_json_body"); }
}
function respond(res,status,payload) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}

export function createConsentHttpHandler({
  consentService,service,trainingService,tenantId,identitySecret,
  policyVersion="rcls-consent-v1",verifyPrincipal,
}) {
  if (!consentService || !service || !tenantId || typeof verifyPrincipal!=="function") {
    throw new TypeError("verified_authentication_bridge_required");
  }
  return async function handle(req,res) {
    const url=new URL(req.url,"http://localhost");
    if (!["/api/rcls/consent","/api/rcls/capture","/api/rcls/training-example"].includes(url.pathname)) return false;
    let principal;
    try { principal=await verifyPrincipal(req); }
    catch(error) {
      const status=error?.code==="RCLS_AUTH_STORE_UNAVAILABLE"?503
        :String(error?.message || "").includes("request_body_too_large")?413:401;
      respond(res,status,{error:status===503?"rcls_authentication_store_unavailable":status===413?"request_body_too_large":"authentication_required"});
      return true;
    }
    if (!principal?.authenticatedSubjectId) {
      respond(res,401,{error:"authentication_required"}); return true;
    }
    if (String(principal.tenantId || "")!==String(tenantId)) {
      respond(res,403,{error:"tenant_scope_violation"}); return true;
    }
    try {
      if (url.pathname==="/api/rcls/consent" && req.method==="GET") {
        const records=await consentService.status({tenantId,authenticatedSubjectId:principal.authenticatedSubjectId});
        respond(res,200,{records}); return true;
      }
      if (url.pathname==="/api/rcls/consent" && req.method==="POST") {
        const body=await readJson(req);
        if (!PURPOSES.includes(body.purpose) || typeof body.granted!=="boolean") {
          respond(res,400,{error:"invalid_consent_request"}); return true;
        }
        const result=await consentService.record({
          tenantId,authenticatedSubjectId:principal.authenticatedSubjectId,
          purpose:body.purpose,granted:body.granted,policyVersion,
        });
        respond(res,201,{ok:true,consent:result}); return true;
      }
      if (url.pathname==="/api/rcls/capture" && req.method==="POST") {
        const body=await readJson(req);
        if (!Array.isArray(body.messages) || body.messages.length>40) {
          respond(res,400,{error:"messages_array_required"}); return true;
        }
        const result=await service.captureForSubject({
          tenantId,authenticatedSubjectId:principal.authenticatedSubjectId,event:{messages:body.messages},
        });
        respond(res,result.accepted?202:200,result); return true;
      }
      if (url.pathname==="/api/rcls/training-example" && req.method==="POST") {
        if (!trainingService) { respond(res,503,{error:"training_examples_unavailable"}); return true; }
        const body=await readJson(req);
        if (typeof body.input!=="string" || typeof body.output!=="string" ||
            body.input.length>6000 || body.output.length>6000) {
          respond(res,400,{error:"training_example_input_output_required"}); return true;
        }
        const userRefHash=hashUserReference({
          tenantId,subjectId:principal.authenticatedSubjectId,secret:identitySecret,
        });
        const result=await trainingService.submitCuratedExample({
          tenantId,userRefHash,input:body.input,output:body.output,sourceRef:body.sourceRef || "user_submitted",
        });
        respond(res,result.accepted?202:200,result); return true;
      }
      respond(res,405,{error:"method_not_allowed"}); return true;
    } catch(error) {
      const status=error?.code==="RCLS_CONSENT_REQUIRED"?409
        :error?.code==="RCLS_ENCRYPTION_KEY_MISSING"?503
        :String(error?.message || "").includes("request_body_too_large")?413:400;
      respond(res,status,{error:String(error?.message || "rcls_request_failed").slice(0,160)});
      return true;
    }
  };
}
