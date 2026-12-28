import { timingSafeEqual } from "node:crypto";
import { createAdminQueue } from "./admin_queue.mjs";

function safeTokenMatch(header, expected) {
  const supplied = String(header || "").replace(/^Bearer\\s+/i,"");
  const a = Buffer.from(supplied);
  const b = Buffer.from(String(expected || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a,b);
}
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    if (chunks.reduce((n,x) => n+x.length,0) > 64_000) throw new Error("request_body_too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function json(res,status,payload) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}

export function createRclsAdminHandler({ repository, service, adminToken }) {
  if (!repository || !service || String(adminToken || "").length < 32) throw new Error("rcls_admin_runtime_not_configured");
  const queue = createAdminQueue(repository);
  return async function handle(req,res) {
    const url = new URL(req.url,"http://localhost");
    if (!url.pathname.startsWith("/api/admin/rcls/")) return false;
    if (!safeTokenMatch(req.headers.authorization,adminToken)) {
      json(res,401,{ error:"unauthorized" }); return true;
    }
    try {
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/conflicts") {
        const items = await queue.list({ status:url.searchParams.get("status") || "open",limit:url.searchParams.get("limit") || 50 });
        json(res,200,{ items }); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/worker/analyze") {
        const body = await readBody(req);
        if (!body.tenantId) { json(res,400,{ error:"tenant_id_required" }); return true; }
        const result = await service.analyzeNext({ tenantId:body.tenantId });
        json(res,200,result); return true;
      }
      const match = url.pathname.match(/^\\/api\\/admin\\/rcls\\/conflicts\\/([0-9a-f-]+)\\/decision$/i);
      if (req.method === "POST" && match) {
        const body = await readBody(req);
        const result = await queue.decide({ ...body, conflictId:match[1] });
        json(res,200,result); return true;
      }
      json(res,404,{ error:"rcls_admin_route_not_found" }); return true;
    } catch (error) {
      const status = error?.code === "RCLS_CONSENT_REQUIRED" ? 409 : 400;
      json(res,status,{ error:String(error?.message || "rcls_request_failed") });
      return true;
    }
  };
}
