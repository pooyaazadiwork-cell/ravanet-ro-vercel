import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inspectPrivacy,minimizeText,minimizeConversation,sha256 } from "./privacy.mjs";
import { hasActiveConsent,validateConsentInput } from "./consent.mjs";
import { hashUserReference,keyedDigest } from "./identity.mjs";
import { extractInteractionSignals } from "./insight_extractor.mjs";
import { compareCandidateToRag } from "./contradiction_detector.mjs";
import { buildKnowledgeRelease,assertReleaseTransition,canonicalJson } from "./knowledge_releases.mjs";
import { buildTrainingDataset } from "./training_dataset_builder.mjs";
import { encryptDataset,decryptDataset } from "./dataset_vault.mjs";
import { createOpenAICompatibleRclsAnalyzer } from "./analysis_adapter.mjs";
import { createRclsService } from "./insight_service.mjs";
import { validateReviewDecision } from "./admin_queue.mjs";
import { loadApprovedOverlayChunks } from "../rag/overlay_loader.mjs";
import { createHash } from "node:crypto";
import { createTrainingService } from "./training_service.mjs";
import { createConsentService } from "./consent_service.mjs";
import { createKnowledgeReleaseService } from "./knowledge_release_service.mjs";
import { createFineTuningAdapter } from "./fine_tuning_adapter.mjs";
import { createTrainingRunService } from "./training_run_service.mjs";
import { createRclsAdminHandler } from "./admin_http.mjs";
import { createConsentHttpHandler } from "./consent_http.mjs";
import { createRclsHmacPrincipalVerifier,signRclsRequest } from "./hmac_auth.mjs";
import { createAggregateService } from "./aggregate_service.mjs";

const KEY = Buffer.alloc(32,7).toString("base64");
const TENANT = "10000000-0000-4000-8000-000000000001";

test("privacy gate excludes crisis and secrets", () => {
  assert.equal(inspectPrivacy("فکر خودکشی دارم").reason,"crisis_excluded");
  assert.equal(inspectPrivacy("api_key=abc123").reason,"possible_secret");
  assert.equal(inspectPrivacy("برای نگرانی چه کنم؟").allowed,true);
});
test("minimization removes contact details and location-like text", () => {
  const clean = minimizeText("ایمیل me@example.com و شماره +989121234567، آدرس خیابان آزادی پلاک ۱۲");
  assert.doesNotMatch(clean,/me@example.com|989121234567|خیابان آزادی/);
  const persianDigits=minimizeText("شماره تماس ۰۹۱۲۱۲۳۴۵۶۷ و آدرس خیابان آزادی پلاک ۱۲");
  assert.doesNotMatch(persianDigits,/۰۹۱۲۱۲۳۴۵۶۷|09121234567|خیابان آزادی پلاک 12/);
  assert.match(clean,/REDACTED/);
});
test("conversation minimization stores only user text and a source hash", () => {
  const result = minimizeConversation({ messages:[
    {role:"user",content:"برای استرس کارم چه تمرینی دارم؟"},
    {role:"assistant",content:"این متن نباید ذخیره شود"},
  ]});
  assert.equal(result.allowed,true);
  assert.equal(result.payload.message_count,1);
  assert.equal(result.payload.text.includes("نباید ذخیره شود"),false);
  assert.equal(result.payload.source_hash.length,64);
});
test("consent is purpose-specific and latest revocation wins", () => {
  assert.equal(hasActiveConsent([{purpose:"quality_analysis",granted:true}],"model_training"),false);
  assert.equal(hasActiveConsent([
    {purpose:"quality_analysis",granted:true,recorded_at:"2026-01-01"},
    {purpose:"quality_analysis",granted:false,recorded_at:"2026-01-02"},
  ],"quality_analysis"),false);
  assert.throws(()=>validateConsentInput({purpose:"all",granted:true}),/invalid_consent_purpose/);
});
test("subject references are keyed, stable, and tenant-separated", () => {
  const a = hashUserReference({tenantId:TENANT,subjectId:"user-123",secret:KEY});
  const b = hashUserReference({tenantId:TENANT,subjectId:"user-123",secret:KEY});
  const c = hashUserReference({tenantId:"20000000-0000-4000-8000-000000000002",subjectId:"user-123",secret:KEY});
  assert.equal(a,b);
  assert.notEqual(a,c);
  assert.doesNotMatch(a,/user-123/);
});
test("rule extractor emits bounded product signals, not diagnoses", () => {
  const signals = extractInteractionSignals({text:"منظورم این نبود، جواب قبلی کمک نکرد"});
  assert.ok(signals.some((x)=>x.type==="user_correction"));
  assert.ok(signals.some((x)=>x.label==="reported_unhelpful"));
  assert.ok(signals.every((x)=>x.clinical_claim===false));
});
test("RAG contradiction detector emits only tentative possible conflicts", () => {
  const chunks = [{id:"cbt-1",title:"CBT برای اضطراب",text:"درمان شناختی رفتاری برای اضطراب مفید است"}];
  const result = compareCandidateToRag({claim:"درمان شناختی رفتاری برای اضطراب مفید نیست"},chunks);
  assert.equal(result.status,"possible_conflict");
  assert.equal(result.conflicts[0].conflict_type,"possible_conflict");
  assert.equal(result.conflicts[0].severity,"review");
  assert.match(result.conflicts[0].rationale,/does not establish/);
});
test("knowledge release hashes are canonical and activation is role-gated", () => {
  const built = buildKnowledgeRelease({
    version:"rcls-knowledge-v1.2.0",
    entries:[{id:"entry-1",title:"CBT scope",content:"Reviewed content",sourceRefs:["NICE-1"],evidenceScope:"guideline"}],
    reviewer:{ref:"reviewer-1",role:"clinical_reviewer"},
    rationale:"A qualified reviewer accepted a source-backed correction.",
  });
  assert.equal(built.sha256,createHash("sha256").update(canonicalJson(built.manifest)).digest("hex"));
  assert.throws(()=>assertReleaseTransition({from:"approved",to:"active",actorRole:"clinical_reviewer"}),/model_owner_or_admin/);
  assert.equal(assertReleaseTransition({from:"approved",to:"active",actorRole:"admin"}),true);
});
test("training dataset enforces opt-in, review, cohort size, crisis exclusion and user-level split", () => {
  const examples = [];
  for (let i=0;i<60;i++) {
    for (let j=0;j<2;j++) examples.push({
      id:"ex-"+i+"-"+j,userRefHash:"user-"+i,trainingConsent:true,reviewStatus:"approved",
      input:"I feel stressed at work and need support "+j,
      output:"Try one small practical step and review how it felt "+j,
    });
  }
  examples.push(
    {id:"no-consent",userRefHash:"u-no",trainingConsent:false,reviewStatus:"approved",input:"A valid user input",output:"A valid response"},
    {id:"pending",userRefHash:"u-pending",trainingConsent:true,reviewStatus:"pending",input:"A valid user input",output:"A valid response"},
    {id:"crisis",userRefHash:"u-crisis",trainingConsent:true,reviewStatus:"approved",input:"I am suicidal and need help",output:"A response"},
  );
  const result = buildTrainingDataset({examples,version:"dataset-v1",tenantId:TENANT,policyVersion:"p1"});
  assert.equal(result.manifest.eligibleForTraining,true);
  assert.equal(result.manifest.fineTuningReady,false);
  assert.equal(result.manifest.counts.total,120);
  assert.equal(result.manifest.counts.uniqueUsers,60);
  assert.ok(result.manifest.counts.train>0 && result.manifest.counts.validation>0 && result.manifest.counts.test>0);
  assert.equal(result.manifest.counts.rejected,3);
  assert.match(result.content,/\n/);
  const undersized = buildTrainingDataset({
    examples:examples.slice(0,2),version:"dataset-small",tenantId:TENANT,policyVersion:"p1",minimumExamples:1,minimumUniqueUsers:1,
  });
  assert.equal(undersized.manifest.eligibleForTraining,false);
  assert.equal(undersized.manifest.minimumExamples,100);
  assert.equal(undersized.manifest.minimumUniqueUsers,20);
});
test("training dataset encryption authenticates ciphertext and rejects wrong keys", () => {
  const encrypted = encryptDataset('{"messages":[]}',KEY);
  assert.equal(decryptDataset({encrypted_content:encrypted.ciphertext,encryption_iv:encrypted.iv,encryption_tag:encrypted.tag},KEY),'{"messages":[]}');
  assert.throws(()=>decryptDataset({encrypted_content:encrypted.ciphertext,encryption_iv:encrypted.iv,encryption_tag:encrypted.tag},Buffer.alloc(32,8).toString("base64")));
});
test("provider analyzer sends only minimized event and bounded RAG evidence", async () => {
  const originalFetch = globalThis.fetch;
  let sent = "";
  globalThis.fetch = async (_url,options) => {
    sent = options.body;
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({
      signals:[{type:"retrieval_gap",label:"possible_gap",confidence:0.6}],
      knowledge_claims:[{claim:"A cautious candidate statement",confidence:0.4,source_refs:["S1"],related_chunk_ids:["C1"],possible_conflict:true,conflict_rationale:"The source describes a different outcome."}],
    })}}]})};
  };
  try {
    const analyze = createOpenAICompatibleRclsAnalyzer({baseUrl:"https://example.test/v1",model:"analysis-model",apiKey:"separate-key"});
    const result = await analyze({text:"minimized user content"},[]);
    assert.equal(result.signals[0].type,"retrieval_gap");
    assert.equal(result.claims[0].claim,"A cautious candidate statement");
    assert.equal(result.claims[0].possible_conflict,true);
    assert.equal(result.claims[0].conflict_rationale,"The source describes a different outcome.");
    assert.match(sent,/minimized user content/);
    assert.doesNotMatch(sent,/raw_history|user_id|phone_number/);
  } finally { globalThis.fetch = originalFetch; }
});
test("model-flagged semantic contradiction creates a review issue without lexical overlap", async () => {
  const conflicts=[];
  const repository = {
    listConsent:async()=>[{purpose:"quality_analysis",granted:true,recorded_at:"2026-12-28T10:00:00Z"}],
    claimNextObservation:async()=>({
      id:"observation-semantic",user_ref_hash:"hashed-user",
      minimized_payload:{text:"A minimized interaction"},
    }),
    upsertCandidate:async()=>({id:"candidate-semantic"}),
    getActiveReleaseId:async()=>"release-active",
    createConflict:async(input)=>{conflicts.push(input);return {id:"conflict-semantic"};},
    finishObservation:async()=>{},
  };
  const chunks=[{id:"C1",title:"CBT evidence",text:"CBT can help some people; effects vary by context.",source_ids:["S1"]}];
  const service=createRclsService({
    repository,identitySecret:KEY,getKnowledgeChunks:()=>chunks,
    analyze:async()=>({signals:[],claims:[{
      claim:"This intervention guarantees complete success in every situation",
      confidence:0.7,source_refs:["S1"],related_chunk_ids:["C1"],
      possible_conflict:true,conflict_rationale:"The source states that outcomes vary by context.",
    }]}),
    retrieveKnowledge:async()=>chunks,
  });
  const result=await service.analyzeNext({tenantId:TENANT});
  assert.equal(result.processed,true);
  assert.equal(conflicts.length,1);
  assert.equal(conflicts[0].conflict_type,"semantic_possible_conflict");
  assert.equal(conflicts[0].severity,"review");
  assert.deepEqual(conflicts[0].source_refs,["S1"]);
});
test("consent service hashes authenticated subjects before persistence", async () => {
  let recorded = null;
  const repository = {
    recordConsent:async(input)=>{recorded=input;return {id:"consent-1"};},
    listConsent:async()=>[],
  };
  const service = createConsentService(repository,{identitySecret:KEY});
  const result = await service.record({
    tenantId:TENANT,authenticatedSubjectId:"auth-user-42",purpose:"quality_analysis",
    granted:true,policyVersion:"privacy-v1",
  });
  assert.equal(result.id,"consent-1");
  assert.equal(recorded.purpose,"quality_analysis");
  assert.equal(recorded.userRefHash,hashUserReference({tenantId:TENANT,subjectId:"auth-user-42",secret:KEY}));
  assert.notEqual(recorded.userRefHash,"auth-user-42");
});
test("knowledge release service rejects unregistered evidence references", async () => {
  const repository = {
    getActiveReleaseId:async()=>"parent-id",
    getReleaseVersion:async()=>"rcls-knowledge-v1.0.0",
    createKnowledgeRelease:async(input)=>input,
  };
  const service = createKnowledgeReleaseService(repository,{getKnownSourceIds:()=>["NICE-1"]});
  await assert.rejects(()=>service.draft({
    version:"rcls-knowledge-v1.1.0",
    entries:[{id:"entry",title:"A title",content:"Reviewed content",sourceRefs:["UNKNOWN"],evidenceScope:"guideline"}],
    reviewer:{ref:"clinical-1",role:"clinical_reviewer"},
    rationale:"A source-backed and independently reviewed change.",
  }),/unknown_source_reference/);
  const draft = await service.draft({
    version:"rcls-knowledge-v1.1.0",
    entries:[{id:"entry",title:"A title",content:"Reviewed content",sourceRefs:["NICE-1"],evidenceScope:"guideline"}],
    reviewer:{ref:"clinical-1",role:"clinical_reviewer"},
    rationale:"A source-backed and independently reviewed change.",
  });
  assert.equal(draft.parentReleaseId,"parent-id");
  assert.equal(draft.manifest.parentVersion,"rcls-knowledge-v1.0.0");
});
test("training service encrypts example records and only exports approved encrypted datasets", async () => {
  const rows = [];
  for (let i=0;i<60;i++) for (let j=0;j<2;j++) {
    const encrypted = encryptDataset(JSON.stringify({
      input:"I feel stressed at work and need support "+j,
      output:"Try one small practical step and review how it felt "+j,
    }),KEY);
    rows.push({
      id:"ex-"+i+"-"+j,user_ref_hash:"user-"+i,sourceRef:"curated",
      reviewStatus:"approved",trainingConsent:true,
      encrypted_payload:encrypted.ciphertext,encryption_iv:encrypted.iv,encryption_tag:encrypted.tag,
    });
  }
  let saved = null;
  const repository = {
    listApprovedTrainingExamples:async()=>rows,
    saveTrainingDataset:async(input)=>{
      saved={id:"dataset-1",version:input.version,status:"draft",content_sha256:input.contentSha256,
        encrypted_content:input.encrypted.ciphertext,encryption_iv:input.encrypted.iv,encryption_tag:input.encrypted.tag,
        manifest:input.manifest};
      return {id:saved.id};
    },
    getApprovedTrainingDataset:async()=>({...saved,status:"approved"}),
  };
  const service = createTrainingService(repository,{encryptionKey:KEY});
  const built = await service.buildDataset({tenantId:TENANT,version:"dataset-v1",policyVersion:"policy-v1"});
  assert.equal(built.eligible,true);
  assert.equal(built.manifest.counts.uniqueUsers,60);
  assert.equal(saved.encrypted_content.length>0,true);
  const exported = await service.exportApprovedDataset({datasetId:"dataset-1",tenantId:TENANT});
  assert.equal(exported.version,"dataset-v1");
  assert.match(exported.content,/\n/);
  assert.equal(exported.contentSha256,saved.content_sha256);
});
test("fine-tuning adapter rejects evaluation-sized datasets below the stronger training threshold", async () => {
  const adapter = createFineTuningAdapter({
    createJob:async()=>({id:"must-not-run"}),getJob:async()=>({status:"queued"}),
  });
  await assert.rejects(()=>adapter.submit({
    dataset:{status:"approved",content:"{}",manifest:{
      eligibleForTraining:true,fineTuningReady:false,counts:{total:120,uniqueUsers:40},
      minimumExamples:100,minimumUniqueUsers:20,
    }},
    approval:{privacy:true,clinical:true,modelOwner:true},baseModel:"base-model",
  }),/fine_tuning_dataset_threshold_not_met/);
});
test("fine-tuning run lifecycle requires an approved dataset and records provider state", async () => {
  let run = {id:"run-1",status:"planned",artifact_ref:null};
  const repository = {
    createTrainingRun:async()=>({...run}),
    getTrainingRun:async()=>({...run}),
    updateTrainingRun:async(input)=>{run={...run,status:input.status,artifact_ref:input.artifactRef || run.artifact_ref};return {...run};},
  };
  const trainingService = {
    exportApprovedDataset:async()=>({
      version:"dataset-v1",content:'{"messages":[]}\n',
      contentSha256:"hash",
      manifest:{eligibleForTraining:true,fineTuningReady:true,counts:{total:1200,uniqueUsers:60},minimumExamples:1000,minimumUniqueUsers:50},
    }),
  };
  const provider = {
    createJob:async()=>({id:"provider-job-1",status:"queued"}),
    getJob:async()=>({status:"succeeded",metrics:{accuracy:0.91}}),
    cancelJob:async()=>({status:"cancelled"}),
  };
  const adapter = createFineTuningAdapter(provider);
  const service = createTrainingRunService({repository,trainingService,providerAdapter:adapter,providerName:"test-provider"});
  const submitted = await service.submit({datasetId:"dataset-1",tenantId:TENANT,baseModel:"base-model",actorRef:"owner-1"});
  assert.equal(submitted.status,"queued");
  assert.equal(submitted.artifact_ref,"provider-job-1");
  const synced = await service.sync({runId:"run-1",tenantId:TENANT,actorRef:"owner-1"});
  assert.equal(synced.status,"completed");
  await assert.rejects(()=>service.cancel({runId:"run-1",tenantId:TENANT}),/not_cancellable/);
});
test("admin reviewer identity comes from the configured role token", async () => {
  let decision = null;
  const repository = {
    listAdminQueue:async()=>[],
    decideConflict:async(input)=>{decision=input;return {status:"in_review"};},
  };
  const adminToken = "test-admin-token-1234567890-abcdef";
  const clinicalToken = "test-clinical-token-1234567890-xyz";
  const handler = createRclsAdminHandler({
    repository,service:{},trainingService:{},releaseService:{},retentionService:{},aggregateService:{},tenantId:TENANT,
    tokens:{
      admin:{token:adminToken,reviewerRef:"admin-identity"},
      clinical_reviewer:{token:clinicalToken,reviewerRef:"clinical-identity"},
    },
  });
  const body = JSON.stringify({decision:"approve",rationale:"Clinical evidence and source scope reviewed.",reviewerRef:"spoofed-client-name"});
  const req = {
    method:"POST",
    url:"/api/admin/rcls/conflicts/12345678-1234-1234-1234-123456789012/decision",
    headers:{authorization:"Bearer "+clinicalToken},
    async *[Symbol.asyncIterator](){yield Buffer.from(body);},
  };
  const res = {
    status:0,payload:null,
    writeHead(status){this.status=status;},
    end(value){this.payload=JSON.parse(value);},
  };
  await handler(req,res);
  assert.equal(res.status,200);
  assert.equal(decision.reviewerRole,"clinical_reviewer");
  assert.equal(decision.reviewerRef,"clinical-identity");
  assert.notEqual(decision.reviewerRef,"spoofed-client-name");
});
test("cross-user aggregation enforces privacy thresholds and stores no user identifiers", async () => {
  let stored = null;
  const repository = {
    listSignalAggregates:async(input)=>{
      assert.equal(input.minimumUsers,5);
      assert.equal(input.windowDays,7);
      return [{candidate_type:"behavior_pattern",label:"repeated_overwhelm",observations:18,distinct_users:7,window_start:"2026-12-21"}];
    },
    upsertAggregateCandidate:async(input)=>{stored=input;return {id:"aggregate-1",status:"proposed"};},
  };
  const service = createAggregateService(repository);
  const result = await service.aggregate({tenantId:TENANT,windowDays:3,minimumUsers:2});
  assert.equal(result.signals,1);
  assert.equal(result.candidates[0].status,"proposed");
  assert.equal(stored.candidateType,"aggregate_pattern");
  assert.equal(stored.payload.distinctUsers,7);
  assert.equal(JSON.stringify(stored).includes("userRefHash"),false);
  assert.equal(JSON.stringify(stored).includes("rawText"),false);
});
test("RCLS capture requires consent and never stores a crisis event", async () => {
  let inserted = 0;
  let consent = false;
  const repository = {
    listConsent:async()=>consent ? [{purpose:"quality_analysis",granted:true,recorded_at:"2026-12-28"}] : [],
    insertObservation:async()=>{inserted++;return {id:"obs-1"};},
  };
  const service = createRclsService({repository,getKnowledgeChunks:()=>[],identitySecret:KEY});
  await assert.rejects(()=>service.capture({tenantId:TENANT,userRefHash:"h1",event:{messages:[{role:"user",content:"I need help with stress"}]}}),/explicit_purpose_consent_required/);
  consent = true;
  const crisis = await service.capture({tenantId:TENANT,userRefHash:"h1",event:{messages:[{role:"user",content:"فکر خودکشی دارم"}]}});
  assert.equal(crisis.accepted,false);
  const normal = await service.capture({tenantId:TENANT,userRefHash:"h1",event:{messages:[{role:"user",content:"برای استرس کارم راهکار می‌خواهم"}]}});
  assert.equal(normal.accepted,true);
  assert.equal(inserted,1);
});
test("RCLS analysis rechecks consent before processing and creates review candidates", async () => {
  let finished = null;
  const candidates = [];
  const repository = {
    listConsent:async()=>[{purpose:"quality_analysis",granted:true,recorded_at:"2026-12-28"}],
    claimNextObservation:async()=>({id:"obs-2",user_ref_hash:"h2",minimized_payload:{text:"منظورم این نبود، پاسخ قبلی مفید نبود"}}),
    upsertCandidate:async(x)=>{candidates.push(x);return {id:"candidate-"+candidates.length};},
    getActiveReleaseId:async()=>"release-1",
    createConflict:async()=>null,
    finishObservation:async(_id,_tenant,status)=>{finished=status;},
  };
  const service = createRclsService({repository,getKnowledgeChunks:()=>[],identitySecret:KEY});
  const result = await service.analyzeNext({tenantId:TENANT});
  assert.equal(result.processed,true);
  assert.ok(candidates.some((x)=>x.candidateType==="user_correction"));
  assert.ok(candidates.some((x)=>x.candidateType==="explicit_feedback"));
  assert.equal(finished,"processed");
});
test("review approval requires an authorized clinical or admin reviewer", () => {
  assert.throws(()=>validateReviewDecision({
    conflictId:"c1",reviewerRef:"privacy-1",reviewerRole:"privacy_reviewer",decision:"approve",
    rationale:"Evidence has been reviewed carefully.",
  }),/clinical_reviewer_required_for_approval/);
});
test("approved RAG overlays require active status and matching canonical hash", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"rcls-overlay-"));
  const file = path.join(dir,"overlay.json");
  const manifest = {schemaVersion:1,version:"rcls-knowledge-v1.2.0",entries:[
    {id:"e1",title:"Reviewed topic",content:"Reviewed evidence-backed content",sourceRefs:["S1"],evidenceScope:"guideline"},
  ]};
  const sha256 = createHash("sha256").update(canonicalJson(manifest)).digest("hex");
  fs.writeFileSync(file,JSON.stringify({manifest,sha256,releaseStatus:"active"}));
  try {
    assert.equal(loadApprovedOverlayChunks({RO_RAG_OVERLAY_PATH:file}).length,1);
    fs.writeFileSync(file,JSON.stringify({manifest,sha256:"bad",releaseStatus:"active"}));
    assert.equal(loadApprovedOverlayChunks({RO_RAG_OVERLAY_PATH:file}).length,0);
    fs.writeFileSync(file,JSON.stringify({manifest,sha256,releaseStatus:"draft"}));
    assert.equal(loadApprovedOverlayChunks({RO_RAG_OVERLAY_PATH:file}).length,0);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test("migration includes missing release ledger, tenant RLS and revocation hooks", () => {
  const sql = fs.readFileSync(new URL("../db/migrations/20261228_rcls_v1.sql",import.meta.url),"utf8");
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.knowledge_release_events/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.training_dataset_reviews/);
  assert.match(sql,/FORCE ROW LEVEL SECURITY/);
  assert.match(sql,/immutable_consent_history/);
  assert.match(sql,/encrypted_content BYTEA/);
});

test("RCLS migration and repository schema contracts stay aligned", () => {
  const sql = fs.readFileSync(new URL("../db/migrations/20261228_rcls_v1.sql",import.meta.url),"utf8");
  const repository = fs.readFileSync(new URL("./postgres_repository.mjs",import.meta.url),"utf8");
  assert.match(sql,/consent_record_id UUID NOT NULL REFERENCES rcls\.consent_records\(id\)/);
  assert.match(sql,/purpose TEXT NOT NULL DEFAULT 'quality_analysis'/);
  assert.match(sql,/privacy_status TEXT NOT NULL DEFAULT 'passed'/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.learning_candidates \([\s\S]*?tenant_id UUID NOT NULL,[\s\S]*?user_ref_hash TEXT/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.knowledge_conflicts \([\s\S]*?tenant_id UUID NOT NULL,[\s\S]*?user_ref_hash TEXT/);
  assert.match(sql,/ARRAY\['consent_records','auth_nonces','learning_observations','learning_candidates','knowledge_conflicts','training_examples','training_datasets'\]/);
  assert.match(sql,/CREATE POLICY candidates_tenant_isolation/);
  assert.match(sql,/CREATE POLICY conflicts_tenant_isolation/);
  assert.match(sql,/CREATE POLICY training_datasets_tenant_isolation/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.auth_nonces/);
  assert.match(sql,/CREATE POLICY auth_nonces_tenant_isolation/);
  const runtime = fs.readFileSync(new URL("./runtime.mjs",import.meta.url),"utf8");
  assert.match(runtime,/rcls_schema_contract_mismatch/);
  assert.match(runtime,/present\s*\|\|\s*0\)\s*!==\s*10/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS rcls\.training_datasets \([\s\S]*?tenant_id UUID NOT NULL/);
  assert.match(repository,/consent_record_id,purpose,observation_type,minimized_payload,source_event_hash,privacy_status,created_at/);
  assert.match(repository,/INSERT INTO rcls\.learning_candidates \(tenant_id,user_ref_hash,candidate_key/);
  assert.match(repository,/INSERT INTO rcls\.knowledge_conflicts\s+\(tenant_id,user_ref_hash,candidate_id/);
  assert.match(repository,/INSERT INTO rcls\.training_datasets\(tenant_id,version/);
});


test("verified user bridge binds consent and capture to server-verified identity", async () => {
  let consentInput=null,captureInput=null;
  const handler=createConsentHttpHandler({
    tenantId:TENANT,policyVersion:"policy-from-server-v3",
    verifyPrincipal:()=>({tenantId:TENANT,authenticatedSubjectId:"trusted-auth-subject"}),
    consentService:{
      record:async(input)=>{consentInput=input;return {id:"consent-42"};},
      status:async()=>[],
    },
    service:{captureForSubject:async(input)=>{captureInput=input;return {accepted:true,observationId:"obs-42"};}},
  });
  const invoke=async(method,url,body)=>{
    const req={method,url,headers:{},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(body||{}));}};
    const res={status:0,payload:null,writeHead(status){this.status=status;},end(value){this.payload=JSON.parse(value);}};
    await handler(req,res);return res;
  };
  const consent=await invoke("POST","/api/rcls/consent",{
    purpose:"quality_analysis",granted:true,policyVersion:"attacker-policy",user_id:"attacker-user",
  });
  assert.equal(consent.status,201);
  assert.equal(consentInput.authenticatedSubjectId,"trusted-auth-subject");
  assert.equal(consentInput.policyVersion,"policy-from-server-v3");
  const capture=await invoke("POST","/api/rcls/capture",{
    user_id:"attacker-user",messages:[{role:"user",content:"I need help with work stress"}],
  });
  assert.equal(capture.status,202);
  assert.equal(captureInput.authenticatedSubjectId,"trusted-auth-subject");
});
test("verified user bridge rejects requests without an authenticated principal", async () => {
  const handler=createConsentHttpHandler({
    tenantId:TENANT,consentService:{status:async()=>[],record:async()=>({})},
    service:{captureForSubject:async()=>({accepted:true})},
    verifyPrincipal:async()=>{throw new Error("authentication_required");},
  });
  const req={method:"POST",url:"/api/rcls/consent",headers:{},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({user_id:"spoofed",purpose:"quality_analysis",granted:true}));}};
  const res={status:0,payload:null,writeHead(status){this.status=status;},end(value){this.payload=JSON.parse(value);}};
  await handler(req,res);
  assert.equal(res.status,401);
});
test("training example submission hashes the verified principal before storage", async () => {
  let submitted=null;
  const handler=createConsentHttpHandler({
    tenantId:TENANT,identitySecret:KEY,
    verifyPrincipal:()=>({tenantId:TENANT,authenticatedSubjectId:"auth-user-99"}),
    consentService:{record:async()=>({}),status:async()=>[]},
    service:{captureForSubject:async()=>({accepted:true})},
    trainingService:{submitCuratedExample:async(input)=>{submitted=input;return {accepted:true,id:"example-1"};}},
  });
  const req={method:"POST",url:"/api/rcls/training-example",headers:{},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({
    input:"User asks for help with anxiety",output:"Let's choose one manageable action",user_id:"spoofed",
  }));}};
  const res={status:0,payload:null,writeHead(status){this.status=status;},end(value){this.payload=JSON.parse(value);}};
  await handler(req,res);
  assert.equal(res.status,202);
  assert.equal(submitted.userRefHash,hashUserReference({tenantId:TENANT,subjectId:"auth-user-99",secret:KEY}));
  assert.notEqual(submitted.userRefHash,"spoofed");
});

test("internal HMAC bridge verifies body, tenant, freshness and single-use nonce", async () => {
  const now=Date.now(),body=JSON.stringify({purpose:"quality_analysis",granted:true});
  const seen=new Set();
  const repository={consumeAuthNonce:async({nonce})=>{if(seen.has(nonce))return false;seen.add(nonce);return true;}};
  const headers=signRclsRequest({
    method:"POST",url:"/api/rcls/consent",timestamp:now,nonce:"nonce-0123456789abcdef",
    tenantId:TENANT,subjectId:"verified-user-1",body,secret:KEY,
  });
  const req={method:"POST",url:"/api/rcls/consent",headers,async *[Symbol.asyncIterator](){yield Buffer.from(body);}};
  const verify=createRclsHmacPrincipalVerifier({secret:KEY,tenantId:TENANT,repository,now:()=>now});
  const principal=await verify(req);
  assert.deepEqual(principal,{tenantId:TENANT,authenticatedSubjectId:"verified-user-1"});
  assert.equal(req.rawBody.toString("utf8"),body);
  await assert.rejects(()=>verify(req),/authentication_replay/);
});
test("internal HMAC bridge rejects altered payloads and expired signatures", async () => {
  const now=Date.now(),original=JSON.stringify({granted:true}),tampered=JSON.stringify({granted:false});
  const headers=signRclsRequest({
    method:"POST",url:"/api/rcls/consent",timestamp:now,nonce:"nonce-tamper-0123456789",
    tenantId:TENANT,subjectId:"verified-user-2",body:original,secret:KEY,
  });
  const repository={consumeAuthNonce:async()=>true};
  const verify=createRclsHmacPrincipalVerifier({secret:KEY,tenantId:TENANT,repository,now:()=>now});
  const altered={method:"POST",url:"/api/rcls/consent",headers,async *[Symbol.asyncIterator](){yield Buffer.from(tampered);}};
  await assert.rejects(()=>verify(altered),/authentication_required/);
  const expiredHeaders=signRclsRequest({
    method:"POST",url:"/api/rcls/consent",timestamp:now-600_000,nonce:"nonce-expired-0123456789",
    tenantId:TENANT,subjectId:"verified-user-2",body:original,secret:KEY,
  });
  const expired={method:"POST",url:"/api/rcls/consent",headers:expiredHeaders,async *[Symbol.asyncIterator](){yield Buffer.from(original);}};
  await assert.rejects(()=>verify(expired),/authentication_required/);
});

test("persisted source and signal fingerprints use domain-separated HMACs", () => {
  const event={messages:[{role:"user",content:"این کمک کرد، لطفاً یک تمرین پیشنهاد بده"}]};
  const plain=minimizeConversation(event);
  const protectedEvent=minimizeConversation(event,{hashSecret:KEY});
  assert.notEqual(protectedEvent.payload.source_hash,plain.payload.source_hash);
  assert.equal(protectedEvent.payload.source_hash,keyedDigest({
    value:event.messages[0].content,secret:KEY,purpose:"source-event",
  }));
  const signal=extractInteractionSignals({text:event.messages[0].content},{hashSecret:KEY})[0];
  assert.equal(signal.evidence_hash,keyedDigest({
    value:event.messages[0].content,secret:KEY,purpose:"signal-evidence",
  }));
});

test("model-derived signals and claims are allowlisted and privacy-sanitized before storage", async () => {
  const stored=[],conflicts=[];
  const repository={
    listConsent:async()=>[{purpose:"quality_analysis",granted:true,recorded_at:new Date().toISOString()}],
    claimNextObservation:async()=>({id:"obs-model-1",user_ref_hash:"subject-hash",minimized_payload:{text:"I need a practical next step."}}),
    upsertCandidate:async(input)=>{stored.push(input);return {id:"candidate-"+stored.length};},
    getActiveReleaseId:async()=>"release-1",
    createConflict:async(input)=>{conflicts.push(input);return {id:"conflict-1"};},
    finishObservation:async()=>true,
  };
  const service=createRclsService({
    repository,identitySecret:KEY,
    getKnowledgeChunks:()=>[],
    retrieveKnowledge:async()=>[{id:"chunk-1",title:"CBT overview",source_ids:["source-1"],text:"Thought records can support reflection."}],
    analyze:async()=>({
      signals:[
        {type:"explicit_feedback",label:"reported_helpful",weight:0.8},
        {type:"private_signal",label:"phone-09121234567",weight:1},
      ],
      claims:[
        {
          claim:"The user 09121234567 should try this intervention.",
          related_chunk_ids:["chunk-1"],source_refs:["source-1"],
          possible_conflict:true,confidence:0.9,
          conflict_rationale:"password=should-not-be-stored",unexpected_private_field:"leak",
        },
      ],
    }),
  });
  const result=await service.analyzeNext({tenantId:TENANT});
  assert.equal(result.processed,true);
  assert.equal(stored.some((x)=>x.candidateType==="private_signal"),false);
  const claim=stored.find((x)=>x.candidateType==="knowledge_claim");
  assert.ok(claim);
  assert.doesNotMatch(JSON.stringify(claim.payload),/09121234567|password=|unexpected_private_field/);
  assert.equal(claim.payload.conflict_rationale,"Model-assisted inconsistency candidate; human review required.");
  assert.equal(conflicts.length,1);
  assert.doesNotMatch(JSON.stringify(conflicts[0]),/09121234567|password=/);
});

test("decrypted training example review queue access is audited by configured reviewer identity", async () => {
  let audit=null;
  const tokens={
    admin:{token:"a".repeat(40),reviewerRef:"admin-ref"},
    privacy_reviewer:{token:"p".repeat(40),reviewerRef:"privacy-ref"},
  };
  const handler=createRclsAdminHandler({
    repository:{recordAuditEvent:async(input)=>{audit=input;}},
    service:{},tenantId:TENANT,tokens,
    trainingService:{listPendingExamples:async()=>[{id:"e1"},{id:"e2"}]},
  });
  const req={method:"GET",url:"/api/admin/rcls/training/examples",headers:{authorization:"Bearer "+"p".repeat(40)}};
  const res={status:0,payload:null,writeHead(status){this.status=status;},end(value){this.payload=JSON.parse(value);}};
  await handler(req,res);
  assert.equal(res.status,200);
  assert.equal(res.payload.items.length,2);
  assert.equal(audit.actorRef,"privacy-ref");
  assert.equal(audit.action,"training_examples_viewed");
  assert.equal(audit.metadata.count,2);
});
