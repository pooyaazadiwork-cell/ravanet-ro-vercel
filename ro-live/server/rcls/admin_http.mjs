import { timingSafeEqual } from "node:crypto";
import { createAdminQueue } from "./admin_queue.mjs";

function safeTokenMatch(header,expected) {
  const supplied = String(header || "").replace(/^Bearer\s+/i,"");
  const a = Buffer.from(supplied);
  const b = Buffer.from(String(expected || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a,b);
}
function resolveRole(header,tokens) {
  for (const [role,record] of Object.entries(tokens || {})) {
    const token = record?.token;
    const reviewerRef = String(record?.reviewerRef || "");
    if (String(token || "").length >= 32 && reviewerRef && safeTokenMatch(header,token)) return {role,reviewerRef};
  }
  return null;
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new Error("request_body_too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function json(res,status,payload) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}
function requireRole(role,allowed) {
  if (!allowed.includes(role)) throw new Error("role_not_authorized_for_action");
}

export function createRclsAdminHandler({
  repository,service,trainingService,trainingRunService,releaseService,retentionService,aggregateService,
  tokens,tenantId,allowedOrigins = [],
}) {
  if (!repository || !service || !tenantId || String(tokens?.admin?.token || "").length < 32 || !tokens?.admin?.reviewerRef) {
    throw new Error("rcls_admin_runtime_not_configured");
  }
  const queue = createAdminQueue(repository);
  return async function handle(req,res) {
    const url = new URL(req.url,"http://localhost");
    if (!url.pathname.startsWith("/api/admin/rcls/")) return false;
    const origin = String(req.headers.origin || "");
    if (origin && !new Set(allowedOrigins).has(origin)) {
      json(res,403,{error:"origin_not_allowed"}); return true;
    }
    const auth = resolveRole(req.headers.authorization,tokens);
    if (!auth) { json(res,401,{error:"unauthorized"}); return true; }
    const {role,reviewerRef} = auth;
    try {
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/conflicts") {
        const items = await queue.list({tenantId,status:url.searchParams.get("status") || "open",limit:url.searchParams.get("limit") || 50});
        json(res,200,{items}); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/candidates") {
        const items = await queue.listCandidates({tenantId,status:url.searchParams.get("status") || "proposed",limit:url.searchParams.get("limit") || 50});
        json(res,200,{items}); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/aggregates") {
        requireRole(role,["admin","model_owner"]);
        const items = await aggregateService.list({
          tenantId,windowDays:url.searchParams.get("windowDays") || 30,
          minimumUsers:url.searchParams.get("minimumUsers") || 5,
        });
        json(res,200,{items}); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/worker/aggregate") {
        requireRole(role,["admin","model_owner"]);
        const body = await readBody(req);
        const result = await aggregateService.aggregate({...body,tenantId});
        json(res,200,result); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/worker/retention") {
        requireRole(role,["admin"]);
        await readBody(req);
        const result = await retentionService.purgeExpired({tenantId});
        json(res,200,result); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/worker/analyze") {
        requireRole(role,["admin","model_owner"]);
        const body = await readBody(req);
        const result = service.analyzeBatch
          ? await service.analyzeBatch({limit:body.limit})
          : await service.analyzeNext({tenantId});
        json(res,200,result); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/releases") {
        requireRole(role,["admin","clinical_reviewer"]);
        const body = await readBody(req);
        const result = await releaseService.draft({
          version:body.version,entries:body.entries,reviewer:{ref:reviewerRef,role},rationale:body.rationale,
        });
        json(res,201,result); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/releases/active/export") {
        requireRole(role,["admin","model_owner"]);
        const result = await releaseService.exportActive();
        if (!result) { json(res,404,{error:"active_release_not_found"}); return true; }
        json(res,200,result); return true;
      }
      const releaseMatch = url.pathname.match(/^\/api\/admin\/rcls\/releases\/([0-9a-f-]+)\/transition$/i);
      if (req.method === "POST" && releaseMatch) {
        requireRole(role,["admin","clinical_reviewer","model_owner"]);
        const body = await readBody(req);
        const input = {releaseId:releaseMatch[1],to:body.to,actorRef:reviewerRef,actorRole:role,rationale:body.rationale};
        const result = body.to === "active" ? await releaseService.activate(input) : await releaseService.transition(input);
        json(res,200,result); return true;
      }
      const candidateMatch = url.pathname.match(/^\/api\/admin\/rcls\/candidates\/([0-9a-f-]+)\/decision$/i);
      if (req.method === "POST" && candidateMatch) {
        requireRole(role,["admin","clinical_reviewer","privacy_reviewer"]);
        const body = await readBody(req);
        const result = await queue.decideCandidate({
          ...body,tenantId,candidateId:candidateMatch[1],reviewerRole:role,reviewerRef,
        });
        json(res,200,result); return true;
      }
      const conflictMatch = url.pathname.match(/^\/api\/admin\/rcls\/conflicts\/([0-9a-f-]+)\/decision$/i);
      if (req.method === "POST" && conflictMatch) {
        requireRole(role,["admin","clinical_reviewer","privacy_reviewer"]);
        const body = await readBody(req);
        const result = await queue.decide({
          ...body,tenantId,conflictId:conflictMatch[1],reviewerRole:role,reviewerRef,
        });
        json(res,200,result); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/training/examples") {
        requireRole(role,["privacy_reviewer","clinical_reviewer"]);
        const items = await trainingService.listPendingExamples({
          tenantId,limit:url.searchParams.get("limit") || 50,
        });
        await repository.recordAuditEvent({
          actorRef:role.reviewerRef,action:"training_examples_viewed",
          objectType:"training_examples",metadata:{count:items.length},
        });
        json(res,200,{items}); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/admin/rcls/training/examples") {
        requireRole(role,["privacy_reviewer","clinical_reviewer"]);
        const items = await trainingService.listPendingExamples({
          tenantId,limit:url.searchParams.get("limit") || 50,
        });
        json(res,200,{items}); return true;
      }
      const exampleMatch = url.pathname.match(/^\/api\/admin\/rcls\/training\/examples\/([0-9a-f-]+)\/review$/i);
      if (req.method === "POST" && exampleMatch) {
        requireRole(role,["privacy_reviewer","clinical_reviewer"]);
        const body = await readBody(req);
        const result = await trainingService.reviewExample({
          ...body,tenantId,exampleId:exampleMatch[1],reviewerRole:role,reviewerRef,
        });
        json(res,200,result); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/training/datasets/build") {
        requireRole(role,["admin"]);
        const body = await readBody(req);
        const result = await trainingService.buildDataset({...body,tenantId});
        json(res,result.eligible ? 201 : 200,result); return true;
      }
      const datasetReview = url.pathname.match(/^\/api\/admin\/rcls\/training\/datasets\/([0-9a-f-]+)\/review$/i);
      if (req.method === "POST" && datasetReview) {
        requireRole(role,["privacy_reviewer","clinical_reviewer","model_owner"]);
        const body = await readBody(req);
        const result = await trainingService.reviewDataset({
          ...body,tenantId,datasetId:datasetReview[1],reviewerRole:role,reviewerRef,
        });
        json(res,200,result); return true;
      }
      const datasetExport = url.pathname.match(/^\/api\/admin\/rcls\/training\/datasets\/([0-9a-f-]+)\/export$/i);
      if (req.method === "GET" && datasetExport) {
        requireRole(role,["model_owner"]);
        const result = await trainingService.exportApprovedDataset({datasetId:datasetExport[1],tenantId});
        json(res,200,result); return true;
      }
      if (req.method === "POST" && url.pathname === "/api/admin/rcls/training/runs") {
        requireRole(role,["model_owner"]);
        if (!trainingRunService) { json(res,503,{error:"fine_tuning_provider_not_configured"}); return true; }
        const body = await readBody(req);
        const result = await trainingRunService.submit({...body,tenantId,actorRef:reviewerRef});
        json(res,201,result); return true;
      }
      const runCancel = url.pathname.match(/^\/api\/admin\/rcls\/training\/runs\/([0-9a-f-]+)\/cancel$/i);
      if (req.method === "POST" && runCancel) {
        requireRole(role,["model_owner"]);
        if (!trainingRunService) { json(res,503,{error:"fine_tuning_provider_not_configured"}); return true; }
        const result = await trainingRunService.cancel({runId:runCancel[1],tenantId,actorRef:reviewerRef});
        json(res,200,result); return true;
      }
      const runMatch = url.pathname.match(/^\/api\/admin\/rcls\/training\/runs\/([0-9a-f-]+)$/i);
      if (req.method === "GET" && runMatch) {
        requireRole(role,["model_owner"]);
        if (!trainingRunService) { json(res,503,{error:"fine_tuning_provider_not_configured"}); return true; }
        const result = await trainingRunService.sync({runId:runMatch[1],tenantId,actorRef:reviewerRef});
        json(res,200,result); return true;
      }
      json(res,404,{error:"rcls_admin_route_not_found"}); return true;
    } catch (error) {
      const status = error?.code === "RCLS_CONSENT_REQUIRED" ? 409
        : error?.code === "RCLS_ENCRYPTION_KEY_MISSING" ? 503
        : error?.message === "role_not_authorized_for_action" ? 403
        : String(error?.message || "").includes("request_body_too_large") ? 413 : 400;
      json(res,status,{error:String(error?.message || "rcls_request_failed").slice(0,200)});
      return true;
    }
  };
}
