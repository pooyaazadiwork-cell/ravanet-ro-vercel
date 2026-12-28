import { createPostgresRclsRepository } from "./postgres_repository.mjs";
import { createRclsService } from "./insight_service.mjs";
import { createTrainingService } from "./training_service.mjs";
import { createKnowledgeReleaseService } from "./knowledge_release_service.mjs";
import { createConsentService } from "./consent_service.mjs";
import { createRetentionService } from "./retention_service.mjs";
import { createRclsAdminHandler } from "./admin_http.mjs";
import { createOpenAICompatibleRclsAnalyzer } from "./analysis_adapter.mjs";
import { createFineTuningAdapter } from "./fine_tuning_adapter.mjs";
import { createTrainingRunService } from "./training_run_service.mjs";
import { createAggregateService } from "./aggregate_service.mjs";
import { getKnowledgeChunks,getKnowledgeSources,retrieveHybrid } from "../rag/retrieve.mjs";

export async function initializeRclsRuntime({ env = process.env,trainingProviders = {} } = {}) {
  if (env.RCLS_ENABLED !== "true") return {enabled:false,reason:"disabled_by_default"};
  if (!env.DATABASE_URL) return {enabled:false,reason:"database_url_missing"};
  const tenantId = String(env.RCLS_TENANT_ID || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    return {enabled:false,reason:"rcls_tenant_id_missing_or_invalid"};
  }
  if (Buffer.from(String(env.RCLS_IDENTITY_HMAC_KEY || ""),"base64").length < 32) {
    return {enabled:false,reason:"identity_hmac_key_missing_or_weak"};
  }
  const tokens = {
    admin:{token:env.RCLS_ADMIN_TOKEN,reviewerRef:env.RCLS_ADMIN_REF},
    clinical_reviewer:{token:env.RCLS_CLINICAL_REVIEW_TOKEN,reviewerRef:env.RCLS_CLINICAL_REVIEWER_REF},
    privacy_reviewer:{token:env.RCLS_PRIVACY_REVIEW_TOKEN,reviewerRef:env.RCLS_PRIVACY_REVIEWER_REF},
    model_owner:{token:env.RCLS_MODEL_OWNER_TOKEN,reviewerRef:env.RCLS_MODEL_OWNER_REF},
  };
  if (String(tokens.admin.token || "").length < 32 || !tokens.admin.reviewerRef) {
    return {enabled:false,reason:"admin_token_or_identity_missing"};
  }
  let pg;
  try { pg = await import("pg"); }
  catch { return {enabled:false,reason:"postgres_driver_unavailable"}; }
  const pool = new pg.Pool({
    connectionString:env.DATABASE_URL,max:4,idleTimeoutMillis:10000,connectionTimeoutMillis:5000,
    ssl:env.RCLS_PG_SSL === "true" ? {rejectUnauthorized:true} : false,
  });
  const repository = createPostgresRclsRepository(pool);
  const analysisConfigured = Boolean(env.RCLS_ANALYSIS_BASE_URL && env.RCLS_ANALYSIS_MODEL && env.RCLS_ANALYSIS_API_KEY);
  const analyzer = analysisConfigured ? createOpenAICompatibleRclsAnalyzer({
    baseUrl:env.RCLS_ANALYSIS_BASE_URL,model:env.RCLS_ANALYSIS_MODEL,apiKey:env.RCLS_ANALYSIS_API_KEY,
  }) : null;
  const service = createRclsService({
    repository,getKnowledgeChunks,identitySecret:env.RCLS_IDENTITY_HMAC_KEY,
    analyze:analyzer,retrieveKnowledge:(text)=>retrieveHybrid(text,5),
  });
  const trainingService = createTrainingService(repository,{encryptionKey:env.RCLS_DATASET_ENCRYPTION_KEY});
  const releaseService = createKnowledgeReleaseService(repository,{getKnownSourceIds:()=>getKnowledgeSources().map((source)=>source.id)});
  const consentService = createConsentService(repository,{identitySecret:env.RCLS_IDENTITY_HMAC_KEY});
  const retentionService = createRetentionService(repository);
  const aggregateService = createAggregateService(repository);
  const providerName = String(env.RCLS_FINETUNE_PROVIDER || "");
  const provider = providerName ? trainingProviders[providerName] : null;
  const trainingRunService = provider ? createTrainingRunService({
    repository,trainingService,providerAdapter:createFineTuningAdapter(provider),providerName,
  }) : null;
  try {
    await pool.query("SELECT 1 FROM rcls.consent_records LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.knowledge_release_events LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_dataset_reviews LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_example_reviews LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_runs LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_examples LIMIT 0");
  } catch (error) {
    await pool.end();
    return {enabled:false,reason:"schema_not_ready",detail:String(error?.message || error).slice(0,160)};
  }
  return {
    enabled:true,tenantId,
    analysisMode:analyzer ? "provider_assisted_with_rules_fallback" : "rules_only",
    handle:createRclsAdminHandler({
      repository,service,trainingService,trainingRunService,releaseService,retentionService,aggregateService,
      tokens,tenantId,allowedOrigins:String(env.RCLS_ADMIN_ORIGINS || "").split(",").map((x)=>x.trim()).filter(Boolean),
    }),
    service,trainingService,trainingRunService,releaseService,consentService,retentionService,aggregateService,repository,
    async close(){await pool.end();},
  };
}
