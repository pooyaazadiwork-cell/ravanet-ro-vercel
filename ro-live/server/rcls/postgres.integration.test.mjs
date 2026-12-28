import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Pool } from "pg";
import { createPostgresRclsRepository } from "./postgres_repository.mjs";
import { createTrainingService } from "./training_service.mjs";

const TENANT="10000000-0000-4000-8000-000000000001";
const OTHER_TENANT="20000000-0000-4000-8000-000000000002";
const ENCRYPTION_KEY=Buffer.alloc(32,11).toString("base64");

test("RCLS migration, tenant RLS, consent, conflict queue and training flow work on PostgreSQL", async (t) => {
  const connectionString=process.env.RCLS_TEST_DATABASE_URL || process.env.DATABASE_URL;
  if(!connectionString) { t.skip("RCLS_TEST_DATABASE_URL is not configured"); return; }
  const adminPool=new Pool({connectionString,max:2});
  let appPool=null;
  try {
    const migration=fs.readFileSync(new URL("../db/migrations/20261228_rcls_v1.sql",import.meta.url),"utf8");
    await adminPool.query(migration);
    await adminPool.query("CREATE ROLE rcls_app_test LOGIN PASSWORD 'rcls_app_test' NOSUPERUSER NOBYPASSRLS");
    await adminPool.query("GRANT USAGE ON SCHEMA rcls TO rcls_app_test");
    await adminPool.query("GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA rcls TO rcls_app_test");
    await adminPool.query("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA rcls TO rcls_app_test");
    const appUrl=new URL(connectionString);
    appUrl.username="rcls_app_test";appUrl.password="rcls_app_test";
    appPool=new Pool({connectionString:appUrl.toString(),max:4});
    const repository=createPostgresRclsRepository(appPool);

    const nonceExpiry=new Date(Date.now()+60_000).toISOString();
    assert.equal(await repository.consumeAuthNonce({tenantId:TENANT,nonce:"nonce-integration-0001",expiresAt:nonceExpiry}),true);
    assert.equal(await repository.consumeAuthNonce({tenantId:TENANT,nonce:"nonce-integration-0001",expiresAt:nonceExpiry}),false);
    assert.equal(await repository.consumeAuthNonce({tenantId:OTHER_TENANT,nonce:"nonce-integration-0001",expiresAt:nonceExpiry}),true);

    await repository.recordConsent({
      tenantId:TENANT,userRefHash:"subject-hash-1",purpose:"quality_analysis",
      granted:true,policyVersion:"test-policy-v1",
    });
    await repository.recordConsent({
      tenantId:OTHER_TENANT,userRefHash:"subject-hash-2",purpose:"quality_analysis",
      granted:true,policyVersion:"test-policy-v1",
    });

    const observation=await repository.insertObservation({
      tenantId:TENANT,userRefHash:"subject-hash-1",purpose:"quality_analysis",
      payload:{text:"minimized quality observation",message_count:1},
      sourceEventHash:"a".repeat(64),createdAt:new Date().toISOString(),
    });
    assert.ok(observation.id);

    const candidate=await repository.upsertCandidate({
      tenantId:TENANT,userRefHash:"subject-hash-1",
      candidateKey:"integration-observation-1:user_correction:response_misalignment",
      candidateType:"user_correction",payload:{label:"response_misalignment",weight:1},
      provenance:{tenantId:TENANT,observationId:observation.id,extractor:"integration-test"},
    });
    assert.ok(candidate.id);

    const releaseId=await repository.getActiveReleaseId();
    assert.ok(releaseId,"migration should create a baseline active release");
    const conflict=await repository.createConflict({
      tenantId:TENANT,userRefHash:"subject-hash-1",candidateId:candidate.id,releaseId,
      severity:"review",confidence:0.5,conflict_type:"possible_conflict",
      claim_candidate:"Candidate statement for a reviewer",
      claim_reference:"Existing RAG source statement",
      affected_chunk_ids:["integration-chunk"],source_refs:["integration-source"],
      rationale:"Integration test conflict; review signal only.",
    });
    assert.ok(conflict?.id);
    const queue=await repository.listAdminQueue({tenantId:TENANT});
    assert.equal(queue.length,1);
    assert.equal(queue[0].id,conflict.id);

    const decision=await repository.decideConflict({
      tenantId:TENANT,conflictId:conflict.id,reviewerRef:"admin-integration",
      reviewerRole:"admin",decision:"reject",
      rationale:"Integration test rejection after review.",evidenceRefs:[],
    });
    assert.equal(decision.status,"resolved_reject");
    await repository.recordConsent({
      tenantId:TENANT,userRefHash:"subject-hash-1",purpose:"quality_analysis",
      granted:false,policyVersion:"test-policy-v1",
    });
    const redactedQueue=await repository.listAdminQueue({tenantId:TENANT,status:"all"});
    assert.equal(redactedQueue[0].claim_candidate,"[REDACTED]");
    const observationState=await appPool.connect();
    try {
      await observationState.query("BEGIN");
      await observationState.query("SELECT set_config('app.tenant_id',$1,true)",[TENANT]);
      const storedObservation=await observationState.query(
        "SELECT privacy_status,minimized_payload FROM rcls.learning_observations WHERE id=$1",[observation.id],
      );
      assert.equal(storedObservation.rows[0].privacy_status,"blocked");
      assert.deepEqual(storedObservation.rows[0].minimized_payload,{});
      await observationState.query("ROLLBACK");
    } finally { observationState.release(); }

    const trainingService=createTrainingService(repository,{encryptionKey:ENCRYPTION_KEY});
    await repository.recordConsent({
      tenantId:TENANT,userRefHash:"subject-hash-1",purpose:"model_training",
      granted:true,policyVersion:"training-policy-v1",
    });
    const submitted=await trainingService.submitCuratedExample({
      tenantId:TENANT,userRefHash:"subject-hash-1",
      input:"I feel overwhelmed at work and need help.",
      output:"Let's identify one manageable action and review it.",
      sourceRef:"integration-test",
    });
    assert.equal(submitted.accepted,true);
    const pending=await trainingService.listPendingExamples({tenantId:TENANT});
    assert.equal(pending.length,1);
    assert.match(pending[0].input,/overwhelmed/);

    await trainingService.reviewExample({
      tenantId:TENANT,exampleId:submitted.id,reviewerRef:"privacy-reviewer-1",
      reviewerRole:"privacy_reviewer",decision:"approve",
      rationale:"Privacy minimization and consent were checked.",
    });
    await trainingService.reviewExample({
      tenantId:TENANT,exampleId:submitted.id,reviewerRef:"clinical-reviewer-1",
      reviewerRole:"clinical_reviewer",decision:"approve",
      rationale:"Clinical quality and scope were checked.",
    });
    const approved=await repository.listApprovedTrainingExamples(TENANT);
    assert.equal(approved.length,1);

    const dataset=await repository.saveTrainingDataset({
      version:"rcls-integration-dataset-v1",
      manifest:{tenantId:TENANT,counts:{total:1,uniqueUsers:1},lineage:[{exampleId:submitted.id,userRefHash:"subject-hash-1"}]},
      contentSha256:"b".repeat(64),consentAudit:{policyVersion:"training-policy-v1"},
      encrypted:{ciphertext:Buffer.from("encrypted"),iv:Buffer.alloc(12,1),tag:Buffer.alloc(16,2)},
    });
    assert.ok(dataset.id);
    for(const [reviewerRole,reviewerRef] of [
      ["privacy_reviewer","privacy-reviewer-dataset"],
      ["clinical_reviewer","clinical-reviewer-dataset"],
      ["model_owner","model-owner-dataset"],
    ]) {
      const reviewed=await repository.reviewTrainingDataset({
        tenantId:TENANT,datasetId:dataset.id,reviewerRole,reviewerRef,
        decision:"approve",rationale:"Dataset review passed all required checks.",
      });
      if(reviewerRole==="model_owner") assert.equal(reviewed.status,"approved");
    }
    const run=await repository.createTrainingRun({
      tenantId:TENANT,datasetId:dataset.id,provider:"integration-provider",
      baseModel:"integration-base",config:{},actorRef:"model-owner-dataset",
    });
    assert.ok(run.id);
    const updatedRun=await repository.updateTrainingRun({
      tenantId:TENANT,id:run.id,status:"queued",actorRef:"model-owner-dataset",
    });
    assert.equal(updatedRun.status,"queued");
    assert.equal((await repository.getTrainingRun(run.id,TENANT)).status,"queued");
    assert.ok(await repository.getApprovedTrainingDataset(dataset.id,TENANT));
    await repository.recordConsent({
      tenantId:TENANT,userRefHash:"subject-hash-1",purpose:"model_training",
      granted:false,policyVersion:"training-policy-v1",
    });
    assert.equal(await repository.getApprovedTrainingDataset(dataset.id,TENANT),null);
    assert.equal((await repository.getTrainingRun(run.id,TENANT)).status,"blocked");
    assert.equal((await repository.listApprovedTrainingExamples(TENANT)).length,0);
    await repository.consumeAuthNonce({
      tenantId:TENANT,nonce:"nonce-expired-cleanup-012345",expiresAt:new Date(Date.now()-60_000).toISOString(),
    });
    const retention=await repository.purgeExpired(TENANT);
    assert.equal(retention.expiredAuthNonces,1);

    const hidden=await appPool.query("SELECT id FROM rcls.learning_observations");
    assert.equal(hidden.rows.length,0,"FORCE RLS must deny reads without tenant context");
    const hiddenDatasets=await appPool.query("SELECT id FROM rcls.training_datasets");
    assert.equal(hiddenDatasets.rows.length,0,"encrypted datasets must be hidden without tenant context");
    const hiddenNonces=await appPool.query("SELECT nonce FROM rcls.auth_nonces");
    assert.equal(hiddenNonces.rows.length,0,"auth replay nonces must be tenant-isolated");
    const scoped=await appPool.connect();
    try {
      await scoped.query("BEGIN");
      await scoped.query("SELECT set_config('app.tenant_id',$1,true)",[TENANT]);
      const own=await scoped.query("SELECT id FROM rcls.learning_observations");
      assert.equal(own.rows.length,1);
      const ownDataset=await scoped.query("SELECT id FROM rcls.training_datasets");
      assert.equal(ownDataset.rows.length,1);
      const ownNonce=await scoped.query("SELECT nonce FROM rcls.auth_nonces");
      assert.equal(ownNonce.rows.length,1);
      const other=await scoped.query("SELECT id FROM rcls.consent_records WHERE tenant_id=$1",[OTHER_TENANT]);
      assert.equal(other.rows.length,0,"tenant RLS must hide another tenant's consent");
      await scoped.query("ROLLBACK");
    } finally { scoped.release(); }
  } finally {
    if(appPool) await appPool.end();
    await adminPool.end();
  }
});
