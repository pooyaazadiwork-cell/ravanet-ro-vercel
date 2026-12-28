import { createPostgresRclsRepository } from "./postgres_repository.mjs";
import { createRclsService } from "./insight_service.mjs";
import { createTrainingService } from "./training_service.mjs";
import { createKnowledgeReleaseService } from "./knowledge_release_service.mjs";
import { createConsentService } from "./consent_service.mjs";
import { createConsentHttpHandler } from "./consent_http.mjs";
import { createRclsHmacPrincipalVerifier } from "./hmac_auth.mjs";
import { createRetentionService } from "./retention_service.mjs";
import { createRclsAdminHandler } from "./admin_http.mjs";
import { createOpenAICompatibleRclsAnalyzer } from "./analysis_adapter.mjs";
import { createFineTuningAdapter } from "./fine_tuning_adapter.mjs";
import { createTrainingRunService } from "./training_run_service.mjs";
import { createAggregateService } from "./aggregate_service.mjs";
import { getKnowledgeChunks,getKnowledgeSources,retrieveHybrid } from "../rag/retrieve.mjs";

export async function initializeRclsRuntime({
  env=process.env,trainingProviders={},verifyPrincipal=null,
}={}) {
  if (env.RCLS_ENABLED !== "true") return {enabled:false,reason:"disabled_by_default"};
  if (!env.DATABASE_URL) return {enabled:false,reason:"database_url_missing"};
  const tenantId = String(env.RCLS_TENANT_ID || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    return {enabled:false,reason:"rcls_tenant_id_missing_or_invalid"};
  }
  const identityKey=Buffer.from(String(env.RCLS_IDENTITY_HMAC_KEY || ""),"base64");
  if (identityKey.length < 32) {
    return {enabled:false,reason:"identity_hmac_key_missing_or_weak"};
  }
  const tokens = {
    admin:{token:env.RCLS_ADMIN_TOKEN,reviewerRef:env.RCLS_ADMIN_REF},
    clinical_reviewer:{token:env.RCLS_CLINICAL_REVIEW_TOKEN,reviewerRef:env.RCLS_CLINICAL_REVIEWER_REF},
    privacy_reviewer:{token:env.RCLS_PRIVACY_REVIEW_TOKEN,reviewerRef:env.RCLS_PRIVACY_REVIEWER_REF},
    model_owner:{token:env.RCLS_MODEL_OWNER_TOKEN,reviewerRef:env.RCLS_MODEL_OWNER_REF},
  };
  const reviewerCredentials=Object.values(tokens);
  if (reviewerCredentials.some((x)=>String(x.token || "").length<32 || !String(x.reviewerRef || "").trim()) ||
      new Set(reviewerCredentials.map((x)=>x.token)).size!==reviewerCredentials.length ||
      new Set(reviewerCredentials.map((x)=>x.reviewerRef)).size!==reviewerCredentials.length) {
    return {enabled:false,reason:"reviewer_credentials_missing_or_not_unique"};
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
  const coreService = createRclsService({
    repository,getKnowledgeChunks,identitySecret:env.RCLS_IDENTITY_HMAC_KEY,
    analyze:analyzer,retrieveKnowledge:(text)=>retrieveHybrid(text,5),
  });
  const datasetEncryptionKey=Buffer.from(String(env.RCLS_DATASET_ENCRYPTION_KEY || ""),"base64");
  const internalAuthKey=Buffer.from(String(env.RCLS_INTERNAL_AUTH_SECRET || ""),"base64");
  const trainingEncryptionReady=datasetEncryptionKey.length===32 &&
    !datasetEncryptionKey.equals(identityKey) &&
    (!internalAuthKey.length || !datasetEncryptionKey.equals(internalAuthKey));
  const requireTrainingEncryption=()=>{
    if(!trainingEncryptionReady) {
      const error=new Error("rcls_training_encryption_key_missing");error.code="RCLS_ENCRYPTION_KEY_MISSING";throw error;
    }
  };
  const coreTraining = createTrainingService(repository,{encryptionKey:env.RCLS_DATASET_ENCRYPTION_KEY});
  const releaseService = createKnowledgeReleaseService(repository,{getKnownSourceIds:()=>getKnowledgeSources().map((source)=>source.id)});
  const coreConsent = createConsentService(repository,{identitySecret:env.RCLS_IDENTITY_HMAC_KEY});
  const coreRetention = createRetentionService(repository);
  const coreAggregate = createAggregateService(repository);
  const providerName = String(env.RCLS_FINETUNE_PROVIDER || "");
  const provider = providerName ? trainingProviders[providerName] : null;
  const coreTrainingRun = provider ? createTrainingRunService({
    repository,trainingService:coreTraining,providerAdapter:createFineTuningAdapter(provider),providerName,
  }) : null;
  const assertTenant = (value) => {
    if (String(value || "") !== tenantId) throw new Error("rcls_tenant_scope_violation");
  };
  const service = {
    captureForSubject(input){assertTenant(input.tenantId);return coreService.captureForSubject(input);},
    capture(input){assertTenant(input.tenantId);return coreService.capture(input);},
    analyzeNext(){return coreService.analyzeNext({tenantId});},
    async analyzeBatch({limit=3}={}) {
      const max=Math.max(1,Math.min(Number(limit)||3,5));
      const results=[];
      for(let i=0;i<max;i++){
        const result=await coreService.analyzeNext({tenantId});
        results.push(result);
        if(!result.processed) break;
      }
      return {processed:results.filter((x)=>x.processed).length,results};
    },
  };
  const consentService = {
    record(input){assertTenant(input.tenantId);return coreConsent.record(input);},
    status(input){assertTenant(input.tenantId);return coreConsent.status(input);},
  };
  const trainingService = {
    submitCuratedExample(input){assertTenant(input.tenantId);requireTrainingEncryption();return coreTraining.submitCuratedExample(input);},
    reviewExample(input){assertTenant(input.tenantId);return coreTraining.reviewExample(input);},
    listPendingExamples(input){assertTenant(input.tenantId);requireTrainingEncryption();return coreTraining.listPendingExamples(input);},
    buildDataset(input){assertTenant(input.tenantId);requireTrainingEncryption();return coreTraining.buildDataset(input);},
    reviewDataset(input){assertTenant(input.tenantId);return coreTraining.reviewDataset(input);},
    exportApprovedDataset(input){assertTenant(input.tenantId);requireTrainingEncryption();return coreTraining.exportApprovedDataset(input);},
  };
  let principalVerifier=null,consentBridgeError=null;
  try {
    if(typeof verifyPrincipal==="function") principalVerifier=verifyPrincipal;
    else if(env.RCLS_INTERNAL_AUTH_SECRET) {
      if(internalAuthKey.length<32 || internalAuthKey.equals(identityKey)) {
        throw new Error("rcls_internal_auth_secret_invalid_or_reused");
      }
      principalVerifier=createRclsHmacPrincipalVerifier({secret:env.RCLS_INTERNAL_AUTH_SECRET,tenantId,repository});
    }
  } catch {
    consentBridgeError="internal_auth_secret_invalid_or_reused";
  }
  const consentHandler = typeof principalVerifier === "function"
    ? createConsentHttpHandler({
        consentService,service,trainingService,tenantId,identitySecret:env.RCLS_IDENTITY_HMAC_KEY,
        policyVersion:env.RCLS_CONSENT_POLICY_VERSION || "rcls-consent-v1",verifyPrincipal:principalVerifier,
      }) : null;
  const retentionService = {purgeExpired(){return coreRetention.purgeExpired({tenantId});}};
  const aggregateService = {
    list(input={}){if(input.tenantId) assertTenant(input.tenantId);return coreAggregate.list({...input,tenantId});},
    aggregate(input={}){if(input.tenantId) assertTenant(input.tenantId);return coreAggregate.aggregate({...input,tenantId});},
  };
  const trainingRunService = coreTrainingRun ? {
    submit(input){assertTenant(input.tenantId);return coreTrainingRun.submit(input);},
    sync(input){assertTenant(input.tenantId);return coreTrainingRun.sync(input);},
    cancel(input){assertTenant(input.tenantId);return coreTrainingRun.cancel(input);},
  } : null;
  try {
    await pool.query("SELECT 1 FROM rcls.consent_records LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.learning_observations LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.learning_candidates LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.knowledge_conflicts LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.knowledge_releases LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.knowledge_release_events LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_datasets LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.review_decisions LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.audit_events LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.knowledge_release_events LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_dataset_reviews LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_example_reviews LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_runs LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.training_examples LIMIT 0");
    await pool.query("SELECT 1 FROM rcls.auth_nonces LIMIT 0");
    const schemaCheck=await pool.query(
      `SELECT COUNT(*)::int AS present FROM information_schema.columns
       WHERE table_schema='rcls' AND (
         (table_name='learning_observations' AND column_name IN ('consent_record_id','purpose','privacy_status')) OR
         (table_name='learning_candidates' AND column_name IN ('tenant_id','user_ref_hash')) OR
         (table_name='knowledge_conflicts' AND column_name IN ('tenant_id','user_ref_hash')) OR
         (table_name='training_datasets' AND column_name IN ('tenant_id')) OR
         (table_name='auth_nonces' AND column_name IN ('tenant_id','nonce'))
       )`,
    );
    if(Number(schemaCheck.rows?.[0]?.present || 0)!==10) throw new Error("rcls_schema_contract_mismatch");
  } catch (error) {
    await pool.end();
    return {enabled:false,reason:"schema_not_ready",detail:String(error?.message || error).slice(0,160)};
  }
  return {
    enabled:true,tenantId,trainingEncryptionReady,consentBridgeError,analysisMode:analyzer ? "provider_assisted_with_rules_fallback" : "rules_only",
    handle:createRclsAdminHandler({
      repository,service,trainingService,trainingRunService,releaseService,retentionService,aggregateService,
      tokens,tenantId,allowedOrigins:String(env.RCLS_ADMIN_ORIGINS || "").split(",").map((x)=>x.trim()).filter(Boolean),
    }),
    consentHandler,service,trainingService,trainingRunService,releaseService,consentService,retentionService,aggregateService,
    async close(){await pool.end();},
  };
}
