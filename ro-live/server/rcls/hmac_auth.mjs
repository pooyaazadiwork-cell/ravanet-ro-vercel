import { createHash,createHmac,timingSafeEqual } from "node:crypto";

function bodyBuffer(body) {
  if(Buffer.isBuffer(body)) return body;
  if(body instanceof Uint8Array) return Buffer.from(body);
  return Buffer.from(String(body ?? ""),"utf8");
}
async function requestBody(req,maxBytes=32_000) {
  if(req.rawBody!==undefined) return bodyBuffer(req.rawBody);
  const chunks=[];let size=0;
  for await(const chunk of req) {
    size+=chunk.length;
    if(size>maxBytes) throw new Error("request_body_too_large");
    chunks.push(chunk);
  }
  const body=Buffer.concat(chunks);
  req.rawBody=body;
  return body;
}
function canonicalRequest({method,path,timestamp,nonce,tenantId,subjectId,bodyHash}) {
  return [method.toUpperCase(),path,String(timestamp),nonce,tenantId,subjectId,bodyHash].join("\n");
}
function hmacSignature(secret,fields) {
  return createHmac("sha256",secret).update(canonicalRequest(fields)).digest("hex");
}

export function signRclsRequest({
  method="POST",url="/api/rcls/consent",timestamp=Date.now(),
  nonce,tenantId,subjectId,body="",secret,
}) {
  const key=Buffer.isBuffer(secret)?secret:Buffer.from(String(secret || ""),"base64");
  if(key.length<32) throw new TypeError("rcls_internal_auth_secret_must_be_32_bytes");
  if(!nonce || !tenantId || !subjectId) throw new TypeError("rcls_signed_identity_fields_required");
  const raw=bodyBuffer(body);
  const parsedUrl=new URL(url,"http://localhost");
  const path=parsedUrl.pathname+parsedUrl.search;
  const bodyHash=createHash("sha256").update(raw).digest("hex");
  const signature=hmacSignature(key,{method,path,timestamp,nonce,tenantId,subjectId,bodyHash});
  return {
    "x-rcls-tenant-id":String(tenantId),
    "x-rcls-subject-id":String(subjectId),
    "x-rcls-timestamp":String(timestamp),
    "x-rcls-nonce":String(nonce),
    "x-rcls-signature":signature,
  };
}

export function createRclsHmacPrincipalVerifier({
  secret,tenantId,repository,now=()=>Date.now(),maxSkewMs=300_000,
}) {
  const key=Buffer.isBuffer(secret)?secret:Buffer.from(String(secret || ""),"base64");
  if(key.length<32 || !tenantId || typeof repository?.consumeAuthNonce!=="function") {
    throw new TypeError("rcls_hmac_verifier_configuration_invalid");
  }
  return async function verifyPrincipal(req) {
    const headers=req.headers || {};
    const signedTenant=String(headers["x-rcls-tenant-id"] || "");
    const subjectId=String(headers["x-rcls-subject-id"] || "");
    const timestampText=String(headers["x-rcls-timestamp"] || "");
    const nonce=String(headers["x-rcls-nonce"] || "");
    const suppliedSignature=String(headers["x-rcls-signature"] || "");
    const timestamp=Number(timestampText);
    if(signedTenant!==String(tenantId) ||
       !/^[A-Za-z0-9._:-]{1,128}$/.test(subjectId) ||
       !/^\d{13}$/.test(timestampText) || !Number.isSafeInteger(timestamp) ||
       Math.abs(now()-timestamp)>maxSkewMs ||
       !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) ||
       !/^[a-f0-9]{64}$/i.test(suppliedSignature) ||
       !["GET","POST"].includes(String(req.method || "").toUpperCase())) {
      throw new Error("authentication_required");
    }
    const raw=await requestBody(req);
    const parsedUrl=new URL(req.url,"http://localhost");
    const path=parsedUrl.pathname+parsedUrl.search;
    const bodyHash=createHash("sha256").update(raw).digest("hex");
    const expected=Buffer.from(hmacSignature(key,{
      method:req.method,path,timestamp:timestampText,nonce,tenantId:signedTenant,subjectId,bodyHash,
    }),"hex");
    const actual=Buffer.from(suppliedSignature,"hex");
    if(actual.length!==expected.length || !timingSafeEqual(actual,expected)) {
      throw new Error("authentication_required");
    }
    let consumed;
    try {
      consumed=await repository.consumeAuthNonce({
        tenantId:signedTenant,nonce,expiresAt:new Date(now()+maxSkewMs).toISOString(),
      });
    } catch {
      const error=new Error("rcls_auth_nonce_store_unavailable");
      error.code="RCLS_AUTH_STORE_UNAVAILABLE";
      throw error;
    }
    if(!consumed) throw new Error("authentication_replay");
    req.rawBody=raw;
    return {tenantId:signedTenant,authenticatedSubjectId:subjectId};
  };
}
