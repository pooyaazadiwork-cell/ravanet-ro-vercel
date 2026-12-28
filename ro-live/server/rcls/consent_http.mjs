async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8_000) throw new Error("consent_request_too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function respond(res,status,payload) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}

export function createConsentHttpHandler({consentService,tenantId,verifyPrincipal}) {
  if (!consentService || !tenantId || typeof verifyPrincipal !== "function") {
    throw new TypeError("verified_authentication_bridge_required");
  }
  return async function handle(req,res) {
    const url = new URL(req.url,"http://localhost");
    if (url.pathname !== "/api/rcls/consent") return false;
    if (!["GET","POST"].includes(req.method)) {
      respond(res,405,{error:"method_not_allowed"}); return true;
    }
    let principal;
    try { principal = await verifyPrincipal(req); }
    catch { respond(res,401,{error:"authentication_required"}); return true; }
    if (!principal?.authenticatedSubjectId) {
      respond(res,401,{error:"authentication_required"}); return true;
    }
    if (String(principal.tenantId || "") !== String(tenantId)) {
      respond(res,403,{error:"tenant_scope_violation"}); return true;
    }
    try {
      if (req.method === "GET") {
        const records = await consentService.status({tenantId,authenticatedSubjectId:principal.authenticatedSubjectId});
        respond(res,200,{records}); return true;
      }
      const body = await readJson(req);
      if (typeof body.granted !== "boolean") {
        respond(res,400,{error:"granted_boolean_required"}); return true;
      }
      const result = await consentService.record({
        tenantId,authenticatedSubjectId:principal.authenticatedSubjectId,
        purpose:body.purpose,granted:body.granted,policyVersion:body.policyVersion,
      });
      respond(res,201,result); return true;
    } catch (error) {
      respond(res,400,{error:String(error?.message || "consent_request_failed").slice(0,160)});
      return true;
    }
  };
}
