import { createHmac } from "node:crypto";

export function hashUserReference({ tenantId,subjectId,secret = process.env.RCLS_IDENTITY_HMAC_KEY }) {
  if (!String(tenantId || "").trim() || !String(subjectId || "").trim()) throw new TypeError("authenticated_tenant_and_subject_required");
  if (Buffer.from(String(secret || ""),"base64").length < 32) throw new Error("RCLS_IDENTITY_HMAC_KEY_must_be_32_bytes_base64");
  return createHmac("sha256",Buffer.from(secret,"base64"))
    .update("rcls:user-reference:v1\0")
    .update(String(tenantId) + ":" + String(subjectId))
    .digest("hex");
}

export function keyedDigest({value,secret=process.env.RCLS_IDENTITY_HMAC_KEY,purpose="content"}) {
  const key=Buffer.from(String(secret || ""),"base64");
  if(key.length<32) throw new Error("RCLS_IDENTITY_HMAC_KEY_must_be_32_bytes_base64");
  const domain=String(purpose || "content").replace(/[^a-z0-9_-]/gi,"").slice(0,48) || "content";
  return createHmac("sha256",key)
    .update("rcls:"+domain+":v1\0")
    .update(String(value ?? ""))
    .digest("hex");
}
