function required(value, name) {
  if (!value) throw new TypeError(name + "_required");
}

export function createPostgresRclsRepository(pool) {
  required(pool?.connect, "postgres_pool");
  async function tenantTransaction(tenantId, fn, userRefHash = null) {
    required(tenantId, "tenant_id");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
      if (userRefHash) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[String(tenantId)+":"+String(userRefHash)]);
      }
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  return {
    async listConsent(subject) {
      return tenantTransaction(subject.tenantId, async (db) => {
        const { rows } = await db.query(
          "SELECT id, purpose, granted, recorded_at, revoked_at FROM rcls.consent_records WHERE tenant_id=$1 AND user_ref_hash=$2 ORDER BY recorded_at DESC",
          [subject.tenantId, subject.userRefHash],
        );
        return rows;
      });
    },

    async consumeAuthNonce({tenantId,nonce,expiresAt}) {
      return tenantTransaction(tenantId,async (db) => {
        await db.query("DELETE FROM rcls.auth_nonces WHERE tenant_id=$1 AND expires_at<=now()",[tenantId]);
        const { rows } = await db.query(
          "INSERT INTO rcls.auth_nonces(tenant_id,nonce,expires_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING nonce",
          [tenantId,nonce,expiresAt],
        );
        return rows.length===1;
      });
    },

    async recordAuditEvent({actorRef="system",action,objectType,objectId=null,metadata={}}) {
      if(!action || !objectType) throw new TypeError("audit_action_and_object_type_required");
      const { rows } = await pool.query(
        `INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata)
         VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id,created_at`,
        [actorRef,action,objectType,objectId,JSON.stringify(metadata || {})],
      );
      return rows[0];
    },

    async recordConsent(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          "INSERT INTO rcls.consent_records (tenant_id,user_ref_hash,purpose,granted,policy_version) VALUES ($1,$2,$3,$4,$5) RETURNING id,purpose,granted,recorded_at",
          [input.tenantId,input.userRefHash,input.purpose,input.granted,input.policyVersion],
        );
        await db.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'consent_recorded','consent',$2,$3::jsonb)",
          ["user:"+input.userRefHash,rows[0].id,JSON.stringify({ purpose:input.purpose,granted:input.granted,policyVersion:input.policyVersion })],
        );
        if (!input.granted && input.purpose === "quality_analysis") {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[String(input.tenantId)+":_aggregate_"]);
          await db.query(
            `UPDATE rcls.learning_candidates SET status='rejected',
             proposed_payload='{"redacted":true}'::jsonb,
             provenance='{"reason":"aggregate_recompute_required"}'::jsonb
             WHERE candidate_type='aggregate_pattern' AND provenance->>'tenantId'=$1`,
            [input.tenantId],
          );
          await db.query(
            `UPDATE rcls.knowledge_conflicts SET status='resolved_reject',claim_candidate='[REDACTED]',
             claim_reference='[REDACTED]',affected_chunk_ids='{}',source_refs='[]'::jsonb,
             rationale='Consent revoked; derived evidence redacted',resolved_at=now()
             WHERE candidate_id IN (
               SELECT id FROM rcls.learning_candidates
               WHERE provenance->>'observationId' IN (
                 SELECT id::text FROM rcls.learning_observations WHERE tenant_id=$1 AND user_ref_hash=$2
               )
             )`,
            [input.tenantId,input.userRefHash],
          );
          await db.query(
            `UPDATE rcls.learning_candidates SET status='rejected',proposed_payload='{"redacted":true}'::jsonb,
             provenance='{"reason":"consent_revoked"}'::jsonb,confidence=NULL
             WHERE provenance->>'observationId' IN (
               SELECT id::text FROM rcls.learning_observations WHERE tenant_id=$1 AND user_ref_hash=$2
             )`,
            [input.tenantId,input.userRefHash],
          );
          await db.query(
            "UPDATE rcls.learning_observations SET privacy_status='blocked',analysis_status='rejected',minimized_payload='{}'::jsonb,source_event_hash=NULL WHERE tenant_id=$1 AND user_ref_hash=$2",
            [input.tenantId,input.userRefHash],
          );
        }
        if (!input.granted && input.purpose === "model_training") {
          await db.query(
            "UPDATE rcls.training_examples SET review_status='rejected',encrypted_payload=NULL,encryption_iv=NULL,encryption_tag=NULL WHERE tenant_id=$1 AND user_ref_hash=$2",
            [input.tenantId,input.userRefHash],
          );
          const { rows: revoked } = await db.query(
            `UPDATE rcls.training_datasets SET status='revoked',encrypted_content=NULL,encryption_iv=NULL,encryption_tag=NULL
             WHERE status IN ('draft','privacy_review','clinical_review','approved','exported')
             AND manifest->'lineage' @> jsonb_build_array(jsonb_build_object('userRefHash',$1::text))
             RETURNING id`,
            [input.userRefHash],
          );
          if (revoked.length) {
            await db.query(
              `UPDATE rcls.training_runs SET status='blocked'
               WHERE dataset_id = ANY($1::uuid[]) AND status IN ('planned','queued','running')`,
              [revoked.map((x)=>x.id)],
            );
            await db.query(
              `UPDATE rcls.model_releases SET status='rolled_back'
               WHERE training_run_id IN (SELECT tr.id FROM rcls.training_runs tr JOIN rcls.training_datasets d ON d.id=tr.dataset_id WHERE d.status='revoked')
               AND status IN ('candidate','canary','active')`,
            );
            await db.query(
              "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'training_consent_revoked','training_datasets',$2,$3::jsonb)",
              ["user:"+input.userRefHash,input.userRefHash,JSON.stringify({ datasets:revoked.map((x)=>x.id),manual_model_rollback_review_required:true })],
            );
          }
        }
        return rows[0];
      }, input.userRefHash);
    },

    async insertObservation(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          `WITH active_consent AS (
             SELECT id FROM (
               SELECT id,granted,revoked_at FROM rcls.consent_records
               WHERE tenant_id=$1 AND user_ref_hash=$2 AND purpose=$3
               ORDER BY recorded_at DESC LIMIT 1
             ) latest WHERE granted=true AND revoked_at IS NULL
           )
           INSERT INTO rcls.learning_observations
             (tenant_id,user_ref_hash,consent_record_id,purpose,observation_type,minimized_payload,source_event_hash,privacy_status,created_at)
           SELECT $1,$2,active_consent.id,$3,'conversation',$4::jsonb,$5,'passed',$6 FROM active_consent
           RETURNING id,analysis_status`,
          [input.tenantId,input.userRefHash,input.purpose,JSON.stringify(input.payload),input.sourceEventHash,input.createdAt],
        );
        if (!rows[0]) { const error = new Error("quality_analysis_consent_required"); error.code = "RCLS_CONSENT_REQUIRED"; throw error; }
        return rows[0];
      },input.userRefHash);
    },

    async claimNextObservation(tenantId) {
      return tenantTransaction(tenantId, async (db) => {
        await db.query(
          `UPDATE rcls.learning_observations SET analysis_status='queued',processing_started_at=NULL
           WHERE tenant_id=$1 AND analysis_status='processing' AND processing_started_at < now() - interval '15 minutes' AND attempt_count < 3`,
          [tenantId],
        );
        await db.query(
          `UPDATE rcls.learning_observations SET analysis_status='held'
           WHERE tenant_id=$1 AND analysis_status='processing' AND processing_started_at < now() - interval '15 minutes' AND attempt_count >= 3`,
          [tenantId],
        );
        const { rows } = await db.query(
          `SELECT id,tenant_id,user_ref_hash,minimized_payload,consent_record_id
           FROM rcls.learning_observations
           WHERE tenant_id=$1 AND analysis_status='queued' AND privacy_status='passed' AND expires_at > now()
           ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [tenantId],
        );
        if (!rows[0]) return null;
        await db.query(
          "UPDATE rcls.learning_observations SET analysis_status='processing',processing_started_at=now(),attempt_count=attempt_count+1 WHERE id=$1",
          [rows[0].id],
        );
        return rows[0];
      });
    },

    async finishObservation(id, tenantId, status) {
      if (!["processed","rejected","held"].includes(status)) throw new TypeError("invalid_observation_status");
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          "UPDATE rcls.learning_observations SET analysis_status=CASE WHEN privacy_status='blocked' THEN 'rejected' ELSE $3 END,processing_started_at=NULL WHERE id=$1 AND tenant_id=$2 RETURNING id",
          [id,tenantId,status],
        );
        if (!rows[0]) throw new Error("observation_not_found");
        return rows[0];
      });
    },

    async purgeExpired(tenantId) {
      return tenantTransaction(tenantId, async (db) => {
        const { rowCount:expiredAuthNonces } = await db.query(
          "DELETE FROM rcls.auth_nonces WHERE tenant_id=$1 AND expires_at<=now()",
          [tenantId],
        );
        const { rows: qualityUsers } = await db.query(
          "SELECT DISTINCT user_ref_hash FROM rcls.learning_observations WHERE tenant_id=$1 AND expires_at<=now() AND privacy_status<>'blocked' ORDER BY user_ref_hash",
          [tenantId],
        );
        let observationsRedacted = 0;
        for (const user of qualityUsers) {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[String(tenantId)+":"+user.user_ref_hash]);
          const { rows: expired } = await db.query(
            "SELECT id FROM rcls.learning_observations WHERE tenant_id=$1 AND user_ref_hash=$2 AND expires_at<=now() AND privacy_status<>'blocked'",
            [tenantId,user.user_ref_hash],
          );
          if (!expired.length) continue;
          const ids = expired.map((x)=>x.id);
          await db.query(
            `UPDATE rcls.knowledge_conflicts SET status='resolved_reject',claim_candidate='[REDACTED]',
             claim_reference='[REDACTED]',affected_chunk_ids='{}',source_refs='[]'::jsonb,
             rationale='Retention expired; derived evidence redacted',resolved_at=now()
             WHERE candidate_id IN (
               SELECT id FROM rcls.learning_candidates
               WHERE provenance->>'observationId' = ANY($1::text[])
             )`,
            [ids.map(String)],
          );
          await db.query(
            `UPDATE rcls.learning_candidates SET status='rejected',proposed_payload='{"redacted":true}'::jsonb,
             provenance='{"reason":"retention_expired"}'::jsonb,confidence=NULL
             WHERE provenance->>'observationId' = ANY($1::text[])`,
            [ids.map(String)],
          );
          const { rows: redacted } = await db.query(
            `UPDATE rcls.learning_observations SET privacy_status='blocked',analysis_status='rejected',
             minimized_payload='{}'::jsonb,source_event_hash=NULL
             WHERE tenant_id=$1 AND id=ANY($2::uuid[]) RETURNING id`,
            [tenantId,ids],
          );
          observationsRedacted += redacted.length;
        }

        if (observationsRedacted > 0) {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[String(tenantId)+":_aggregate_"]);
          await db.query(
            `UPDATE rcls.learning_candidates SET status='rejected',
             proposed_payload='{"redacted":true}'::jsonb,
             provenance='{"reason":"aggregate_recompute_required"}'::jsonb
             WHERE candidate_type='aggregate_pattern' AND provenance->>'tenantId'=$1`,
            [tenantId],
          );
        }
        const { rows: expiredExamples } = await db.query(
          "SELECT id,user_ref_hash FROM rcls.training_examples WHERE tenant_id=$1 AND expires_at<=now() AND encrypted_payload IS NOT NULL ORDER BY user_ref_hash,id",
          [tenantId],
        );
        const revokedDatasets = [];
        for (const example of expiredExamples) {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[String(tenantId)+":"+example.user_ref_hash]);
          await db.query(
            "UPDATE rcls.training_examples SET review_status='rejected',encrypted_payload=NULL,encryption_iv=NULL,encryption_tag=NULL WHERE tenant_id=$1 AND id=$2",
            [tenantId,example.id],
          );
          const { rows } = await db.query(
            `UPDATE rcls.training_datasets SET status='revoked',encrypted_content=NULL,encryption_iv=NULL,encryption_tag=NULL
             WHERE status IN ('draft','privacy_review','clinical_review','approved','exported')
             AND manifest->'lineage' @> jsonb_build_array(jsonb_build_object('exampleId',$1::text)) RETURNING id`,
            [String(example.id)],
          );
          revokedDatasets.push(...rows);
        }
        if (revokedDatasets.length) {
          const datasetIds = [...new Set(revokedDatasets.map((x)=>x.id))];
          await db.query(
            "UPDATE rcls.training_runs SET status='blocked' WHERE dataset_id=ANY($1::uuid[]) AND status IN ('planned','queued','running')",
            [datasetIds],
          );
          await db.query(
            `UPDATE rcls.model_releases SET status='rolled_back'
             WHERE training_run_id IN (SELECT tr.id FROM rcls.training_runs tr WHERE tr.dataset_id=ANY($1::uuid[]))
             AND status IN ('candidate','canary','active')`,
            [datasetIds],
          );
        }
        await db.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ('system','retention_purge','tenant',$1,$2::jsonb)",
          [tenantId,JSON.stringify({ observationsRedacted,expiredExamples:expiredExamples.length,datasetsRevoked:revokedDatasets.length })],
        );
        return { observationsRedacted,expiredExamples:expiredExamples.length,datasetsRevoked:revokedDatasets.length,expiredAuthNonces };
      });
    },

    async upsertCandidate(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          `WITH active_consent AS (
             SELECT id FROM (
               SELECT id,granted,revoked_at FROM rcls.consent_records
               WHERE tenant_id=$6 AND user_ref_hash=$7 AND purpose='quality_analysis'
               ORDER BY recorded_at DESC LIMIT 1
             ) latest WHERE granted=true AND revoked_at IS NULL
           )
           INSERT INTO rcls.learning_candidates (tenant_id,user_ref_hash,candidate_key,candidate_type,proposed_payload,provenance,confidence)
           SELECT $6,$7,$1,$2,$3::jsonb,$4::jsonb,$5 FROM active_consent
           ON CONFLICT (candidate_key) DO UPDATE SET candidate_key=EXCLUDED.candidate_key
           RETURNING id,candidate_key,status`,
          [input.candidateKey,input.candidateType,JSON.stringify(input.payload),JSON.stringify(input.provenance),input.payload?.weight ?? input.payload?.confidence ?? null,input.tenantId,input.userRefHash],
        );
        if (!rows[0]) { const error = new Error("quality_analysis_consent_required"); error.code = "RCLS_CONSENT_REQUIRED"; throw error; }
        return rows[0];
      },input.userRefHash);
    },

    async getActiveReleaseId() {
      const { rows } = await pool.query(
        `SELECT r.id FROM rcls.knowledge_releases r
         JOIN LATERAL (SELECT status,created_at FROM rcls.knowledge_release_events e WHERE e.release_id=r.id ORDER BY created_at DESC LIMIT 1) state ON true
         WHERE state.status='active' ORDER BY state.created_at DESC LIMIT 1`,
      );
      return rows[0]?.id || null;
    },

    async createConflict(input) {
      if (!input.releaseId) return null;
      return tenantTransaction(input.tenantId,async (db) => {
        const { rows } = await db.query(
          `WITH active_consent AS (
             SELECT id FROM (
               SELECT id,granted,revoked_at FROM rcls.consent_records
               WHERE tenant_id=$1 AND user_ref_hash=$2 AND purpose='quality_analysis'
               ORDER BY recorded_at DESC LIMIT 1
             ) latest WHERE granted=true AND revoked_at IS NULL
           )
           INSERT INTO rcls.knowledge_conflicts
             (tenant_id,user_ref_hash,candidate_id,release_id,severity,confidence,conflict_type,claim_candidate,claim_reference,affected_chunk_ids,source_refs,rationale)
           SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12
           FROM active_consent
           JOIN rcls.learning_candidates lc ON lc.id=$3 AND lc.status <> 'rejected'
           RETURNING id,status,severity`,
          [input.tenantId,input.userRefHash,input.candidateId,input.releaseId,input.severity,input.confidence ?? null,input.conflict_type,
            input.claim_candidate,input.claim_reference,input.affected_chunk_ids || [],JSON.stringify(input.source_refs || []),input.rationale],
        );
        return rows[0] || null;
      },input.userRefHash);
    },

    async listSignalAggregates({ tenantId,windowDays = 30,minimumUsers = 5 }) {
      return tenantTransaction(tenantId,async (db) => {
        const { rows } = await db.query(
          `SELECT lc.candidate_type,lc.proposed_payload->>'label' AS label,
             COUNT(*)::int AS observations,COUNT(DISTINCT o.user_ref_hash)::int AS distinct_users,
             (now()-make_interval(days=>$2)) AS window_start
           FROM rcls.learning_candidates lc
           JOIN rcls.learning_observations o ON lc.provenance->>'observationId'=o.id::text
           WHERE o.tenant_id=$1 AND o.created_at>=now()-make_interval(days=>$2)
             AND o.privacy_status='passed' AND o.analysis_status='processed'
             AND lc.status IN ('proposed','review','approved')
             AND lc.candidate_type IN ('user_correction','explicit_feedback','intent_signal','behavior_pattern','retrieval_gap')
             AND COALESCE(lc.proposed_payload->>'label','') <> ''
           GROUP BY lc.candidate_type,lc.proposed_payload->>'label'
           HAVING COUNT(DISTINCT o.user_ref_hash)>=$3
           ORDER BY distinct_users DESC,observations DESC LIMIT 50`,
          [tenantId,windowDays,minimumUsers],
        );
        return rows;
      });
    },

    async upsertAggregateCandidate(input) {
      const tenantId=input.provenance.tenantId;
      return tenantTransaction(tenantId,async (db) => {
        const { rows: counts } = await db.query(
          `SELECT COUNT(*)::int AS observations,COUNT(DISTINCT o.user_ref_hash)::int AS distinct_users
           FROM rcls.learning_candidates lc
           JOIN rcls.learning_observations o ON lc.provenance->>'observationId'=o.id::text
           WHERE o.tenant_id=$1 AND lc.candidate_type=$2 AND lc.proposed_payload->>'label'=$3
             AND o.created_at>=now()-make_interval(days=>$4)
             AND o.privacy_status='passed' AND o.analysis_status='processed'
             AND lc.status IN ('proposed','review','approved')`,
          [tenantId,input.payload.signalType,input.payload.label,input.payload.windowDays],
        );
        if (Number(counts[0]?.distinct_users || 0)<Number(input.payload.minimumUsers || 5)) return null;
        const { rows } = await db.query(
          `INSERT INTO rcls.learning_candidates AS existing
             (tenant_id,user_ref_hash,candidate_key,candidate_type,proposed_payload,provenance,status)
           VALUES ($1,NULL,$2,'aggregate_pattern',$3::jsonb,$4::jsonb,'proposed')
           ON CONFLICT(candidate_key) DO UPDATE SET
             proposed_payload=EXCLUDED.proposed_payload,provenance=EXCLUDED.provenance,
             status=CASE WHEN existing.provenance->>'reason'='aggregate_recompute_required' THEN 'proposed' ELSE existing.status END
           RETURNING id,candidate_key,status`,
          [tenantId,input.candidateKey,JSON.stringify(input.payload),JSON.stringify(input.provenance)],
        );
        return rows[0];
      },"_aggregate_");
    },

    async listCandidates({ tenantId,status = "proposed",limit = 50 } = {}) {
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT id,candidate_key,candidate_type,proposed_payload,provenance,confidence,status,created_at
           FROM rcls.learning_candidates
           WHERE tenant_id=$1 AND ($2='all' OR status=$2)
           ORDER BY created_at DESC LIMIT $3`,
          [tenantId,status,Math.max(1,Math.min(Number(limit)||50,100))],
        );
        return rows;
      });
    },

    async decideCandidate(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)",[String(input.tenantId)]);
        const { rows } = await client.query(
          "SELECT id,status FROM rcls.learning_candidates WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [input.candidateId,input.tenantId],
        );
        if (!rows[0] || !["proposed","triage","review"].includes(rows[0].status)) throw new Error("candidate_not_reviewable");
        const { rows: decisions } = await client.query(
          `INSERT INTO rcls.review_decisions(candidate_id,reviewer_ref,reviewer_role,decision,rationale,evidence_refs)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
          [input.candidateId,input.reviewerRef,input.reviewerRole,input.decision,input.rationale,JSON.stringify(input.evidenceRefs || [])],
        );
        const status = input.decision === "approve" ? "approved"
          : input.decision === "reject" ? "rejected" : "review";
        await client.query("UPDATE rcls.learning_candidates SET status=$2 WHERE id=$1",[input.candidateId,status]);
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'learning_candidate_reviewed','learning_candidate',$2,$3::jsonb)",
          [input.reviewerRef,input.candidateId,JSON.stringify({ role:input.reviewerRole,decision:input.decision })],
        );
        await client.query("COMMIT");
        return { decisionId:decisions[0].id,candidateId:input.candidateId,status };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async listAdminQueue({ tenantId,status = "open",limit = 50 } = {}) {
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT c.id,c.severity,c.conflict_type,c.confidence,c.claim_candidate,c.claim_reference,c.affected_chunk_ids,c.source_refs,c.rationale,c.status,c.created_at,
                  lc.id AS candidate_id,lc.proposed_payload,lc.provenance
           FROM rcls.knowledge_conflicts c JOIN rcls.learning_candidates lc ON lc.id=c.candidate_id
           WHERE c.tenant_id=$1 AND ($2='all' OR c.status=$2)
           ORDER BY CASE c.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'review' THEN 2 ELSE 3 END,c.created_at
           LIMIT $3`,
          [tenantId,status,Math.max(1,Math.min(Number(limit)||50,100))],
        );
        return rows;
      });
    },

    async decideConflict(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)",[String(input.tenantId)]);
        const { rows } = await client.query(
          "SELECT c.id,c.candidate_id,c.status FROM rcls.knowledge_conflicts c JOIN rcls.learning_candidates lc ON lc.id=c.candidate_id WHERE c.id=$1 AND c.tenant_id=$2 FOR UPDATE OF c",
          [input.conflictId,input.tenantId],
        );
        if (!rows[0]) throw new Error("conflict_not_found");
        const { rows: decisionRows } = await client.query(
          `INSERT INTO rcls.review_decisions (candidate_id,conflict_id,reviewer_ref,reviewer_role,decision,rationale,evidence_refs)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING id`,
          [rows[0].candidate_id,input.conflictId,input.reviewerRef,input.reviewerRole,input.decision,input.rationale,JSON.stringify(input.evidenceRefs || [])],
        );
        const status = input.decision === "approve" ? "resolved_accept_new_version"
          : input.decision === "reject" ? "resolved_reject"
          : input.decision === "keep_unresolved" ? "unresolved" : "in_review";
        await client.query("UPDATE rcls.knowledge_conflicts SET status=$2,resolved_at=CASE WHEN $2 IN ('resolved_accept_new_version','resolved_reject') THEN now() ELSE NULL END WHERE id=$1", [input.conflictId,status]);
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'conflict_reviewed','knowledge_conflict',$2,$3::jsonb)",
          [input.reviewerRef,input.conflictId,JSON.stringify({ role: input.reviewerRole, decision: input.decision })],
        );
        await client.query("COMMIT");
        return { decisionId: decisionRows[0].id, status };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async getActiveReleaseEnvelope() {
      const { rows } = await pool.query(
        `SELECT r.id,r.version,r.manifest,r.content_sha256
         FROM rcls.knowledge_releases r
         JOIN LATERAL (SELECT status,created_at FROM rcls.knowledge_release_events e WHERE e.release_id=r.id ORDER BY created_at DESC LIMIT 1) state ON true
         WHERE state.status='active' ORDER BY state.created_at DESC LIMIT 1`,
      );
      if (!rows[0]) return null;
      return { manifest:rows[0].manifest,sha256:rows[0].content_sha256,releaseStatus:"active",version:rows[0].version };
    },

    async getReleaseVersion(releaseId) {
      const { rows } = await pool.query("SELECT version FROM rcls.knowledge_releases WHERE id=$1",[releaseId]);
      return rows[0]?.version || null;
    },

    async getReleaseState(releaseId) {
      const { rows } = await pool.query(
        "SELECT status,actor_ref,actor_role FROM rcls.knowledge_release_events WHERE release_id=$1 ORDER BY created_at DESC LIMIT 1",
        [releaseId],
      );
      return rows[0] || null;
    },

    async createKnowledgeRelease({ version,parentReleaseId,manifest,sha256,actorRef,actorRole }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          "INSERT INTO rcls.knowledge_releases(version,parent_release_id,manifest,content_sha256,status,created_by) VALUES ($1,$2,$3::jsonb,$4,'draft',$5) RETURNING id,version",
          [version,parentReleaseId,JSON.stringify(manifest),sha256,actorRef],
        );
        await client.query(
          "INSERT INTO rcls.knowledge_release_events(release_id,status,actor_ref,actor_role,rationale) VALUES ($1,'draft',$2,$3,'Created immutable release manifest')",
          [rows[0].id,actorRef,actorRole || 'admin'],
        );
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,after_hash) VALUES ($1,'knowledge_release_created','knowledge_release',$2,$3)",
          [actorRef,rows[0].id,sha256],
        );
        await client.query("COMMIT");
        return rows[0];
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async appendReleaseEvent({ releaseId,status,actorRef,actorRole,rationale }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM rcls.knowledge_releases WHERE id=$1 FOR UPDATE",[releaseId]);
        const { rows } = await client.query(
          "SELECT status FROM rcls.knowledge_release_events WHERE release_id=$1 ORDER BY created_at DESC LIMIT 1",
          [releaseId],
        );
        if (!rows[0]) throw new Error("release_not_found");
        await client.query(
          "INSERT INTO rcls.knowledge_release_events(release_id,status,actor_ref,actor_role,rationale) VALUES ($1,$2,$3,$4,$5)",
          [releaseId,status,actorRef,actorRole,rationale],
        );
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'knowledge_release_transition','knowledge_release',$2,$3::jsonb)",
          [actorRef,releaseId,JSON.stringify({ from: rows[0].status, to: status, role: actorRole })],
        );
        await client.query("COMMIT");
        return { releaseId,status };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async addTrainingExample(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          `WITH consent AS (
             SELECT id FROM (
               SELECT id,granted,revoked_at FROM rcls.consent_records
               WHERE tenant_id=$1 AND user_ref_hash=$2 AND purpose='model_training'
               ORDER BY recorded_at DESC LIMIT 1
             ) latest WHERE granted=true AND revoked_at IS NULL
           )
           INSERT INTO rcls.training_examples(tenant_id,user_ref_hash,consent_record_id,encrypted_payload,encryption_iv,encryption_tag,source_ref)
           SELECT $1,$2,consent.id,$3,$4,$5,$6 FROM consent RETURNING id,review_status`,
          [input.tenantId,input.userRefHash,input.encrypted.ciphertext,input.encrypted.iv,input.encrypted.tag,input.sourceRef],
        );
        if (!rows[0]) { const error = new Error("training_consent_required"); error.code = "RCLS_CONSENT_REQUIRED"; throw error; }
        return rows[0];
      }, input.userRefHash);
    },

    async listPendingTrainingExamples(tenantId,limit=50) {
      return tenantTransaction(tenantId,async (db) => {
        const { rows } = await db.query(
          `SELECT e.id,e.encrypted_payload,e.encryption_iv,e.encryption_tag,e.source_ref,e.created_at,e.review_status
           FROM rcls.training_examples e
           JOIN LATERAL (
             SELECT granted FROM rcls.consent_records c
             WHERE c.tenant_id=e.tenant_id AND c.user_ref_hash=e.user_ref_hash AND c.purpose='model_training'
             ORDER BY c.recorded_at DESC LIMIT 1
           ) latest ON latest.granted=true
           WHERE e.tenant_id=$1 AND e.review_status='pending' AND e.expires_at>now()
             AND e.encrypted_payload IS NOT NULL
           ORDER BY e.created_at LIMIT $2`,
          [tenantId,Math.max(1,Math.min(Number(limit)||50,100))],
        );
        return rows;
      });
    },

    async reviewTrainingExample(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT e.id,e.user_ref_hash,e.tenant_id,e.review_status,e.expires_at,
             (SELECT granted FROM rcls.consent_records c WHERE c.tenant_id=e.tenant_id AND c.user_ref_hash=e.user_ref_hash AND c.purpose='model_training' ORDER BY recorded_at DESC LIMIT 1) AS consent_active
           FROM rcls.training_examples e WHERE e.id=$1 AND e.tenant_id=$2 FOR UPDATE`,
          [input.exampleId,input.tenantId],
        );
        if (!rows[0] || rows[0].review_status !== "pending" || new Date(rows[0].expires_at).getTime() <= Date.now()) throw new Error("training_example_not_reviewable");
        if (rows[0].consent_active !== true) throw new Error("training_consent_revoked");
        await db.query(
          "INSERT INTO rcls.training_example_reviews(example_id,reviewer_ref,reviewer_role,decision,rationale) VALUES ($1,$2,$3,$4,$5)",
          [input.exampleId,input.reviewerRef,input.reviewerRole,input.decision,input.rationale],
        );
        const { rows: latest } = await db.query(
          `SELECT DISTINCT ON (reviewer_role) reviewer_role,reviewer_ref,decision FROM rcls.training_example_reviews
           WHERE example_id=$1 ORDER BY reviewer_role,created_at DESC`,
          [input.exampleId],
        );
        const decisions = new Map(latest.map((row) => [row.reviewer_role,row.decision]));
        const status = input.decision === "reject" || [...decisions.values()].includes("reject") ? "rejected"
          : decisions.get("privacy_reviewer") === "approve" && decisions.get("clinical_reviewer") === "approve" &&
            latest.find((x)=>x.reviewer_role==="privacy_reviewer")?.reviewer_ref !== latest.find((x)=>x.reviewer_role==="clinical_reviewer")?.reviewer_ref ? "approved" : "pending";
        await db.query(
          "UPDATE rcls.training_examples SET review_status=$2,reviewed_by=$3,encrypted_payload=CASE WHEN $2='rejected' THEN NULL ELSE encrypted_payload END,encryption_iv=CASE WHEN $2='rejected' THEN NULL ELSE encryption_iv END,encryption_tag=CASE WHEN $2='rejected' THEN NULL ELSE encryption_tag END WHERE id=$1",
          [input.exampleId,status,input.reviewerRef],
        );
        await db.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'training_example_reviewed','training_example',$2,$3::jsonb)",
          [input.reviewerRef,input.exampleId,JSON.stringify({ role:input.reviewerRole,decision:input.decision,status })],
        );
        return { exampleId:input.exampleId,status };
      });
    },

    async saveTrainingDataset(input) {
      return tenantTransaction(input.manifest.tenantId,async (db) => {
        const { rows } = await db.query(
          `INSERT INTO rcls.training_datasets(tenant_id,version,manifest,content_sha256,consent_audit,split_strategy,status,encrypted_content,encryption_iv,encryption_tag)
           VALUES ($1,$2,$3::jsonb,$4,$5::jsonb,'user_disjoint','draft',$6,$7,$8) RETURNING id,version,status`,
          [input.manifest.tenantId,input.version,JSON.stringify(input.manifest),input.contentSha256,JSON.stringify(input.consentAudit),input.encrypted.ciphertext,input.encrypted.iv,input.encrypted.tag],
        );
        await db.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,after_hash,metadata) VALUES ('system','training_dataset_created','training_dataset',$1,$2,$3::jsonb)",
          [rows[0].id,input.contentSha256,JSON.stringify({ version:input.version, counts:input.manifest.counts })],
        );
        return rows[0];
      });
    },

    async createTrainingRun(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)",[String(input.tenantId)]);
        const { rows: datasetRows } = await client.query(
          "SELECT id FROM rcls.training_datasets WHERE id=$1 AND tenant_id=$2 AND status='approved' FOR UPDATE",
          [input.datasetId,input.tenantId],
        );
        if (!datasetRows[0]) throw new Error("approved_training_dataset_required");
        const { rows } = await client.query(
          `INSERT INTO rcls.training_runs(dataset_id,provider,base_model,config,status)
           VALUES ($1,$2,$3,$4::jsonb,'planned')
           RETURNING id,dataset_id,provider,base_model,status,created_at`,
          [input.datasetId,input.provider,input.baseModel,JSON.stringify(input.config || {})],
        );
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'training_run_created','training_run',$2,$3::jsonb)",
          [input.actorRef,rows[0].id,JSON.stringify({ datasetId:input.datasetId,provider:input.provider,baseModel:input.baseModel })],
        );
        await client.query("COMMIT");
        return rows[0];
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async getTrainingRun(id,tenantId) {
      return tenantTransaction(tenantId,async (db) => {
        const { rows } = await db.query(
          "SELECT tr.id,tr.dataset_id,tr.provider,tr.base_model,tr.status,tr.metrics,tr.artifact_ref,tr.created_at,tr.completed_at FROM rcls.training_runs tr JOIN rcls.training_datasets d ON d.id=tr.dataset_id WHERE tr.id=$1 AND d.tenant_id=$2",
          [id,tenantId],
        );
        return rows[0] || null;
      });
    },

    async updateTrainingRun(input) {
      if (!["planned","queued","running","completed","failed","cancelled","blocked"].includes(input.status)) {
        throw new TypeError("invalid_training_run_status");
      }
      return tenantTransaction(input.tenantId,async (db) => {
        const { rows } = await db.query(
          `UPDATE rcls.training_runs SET status=$2,
             metrics=COALESCE($3::jsonb,metrics),
             artifact_ref=COALESCE($4,artifact_ref),
             completed_at=CASE WHEN $2 IN ('completed','failed','cancelled','blocked') THEN now() ELSE completed_at END
           WHERE id=$1 AND status NOT IN ('completed','failed','cancelled','blocked')
             AND EXISTS (SELECT 1 FROM rcls.training_datasets d WHERE d.id=rcls.training_runs.dataset_id AND d.tenant_id=$5)
           RETURNING id,dataset_id,provider,base_model,status,metrics,artifact_ref,created_at,completed_at`,
          [input.id,input.status,input.metrics ? JSON.stringify(input.metrics) : null,input.artifactRef || null,input.tenantId],
        );
        if (!rows[0]) throw new Error("training_run_not_found_or_terminal");
        await db.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'training_run_status_changed','training_run',$2,$3::jsonb)",
          [input.actorRef || "system",input.id,JSON.stringify({ status:input.status })],
        );
        return rows[0];
      });
    },

    async reviewTrainingDataset(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)",[String(input.tenantId)]);
        const { rows } = await client.query("SELECT id,status FROM rcls.training_datasets WHERE id=$1 AND tenant_id=$2 FOR UPDATE",[input.datasetId,input.tenantId]);
        if (!rows[0] || ["revoked","exported"].includes(rows[0].status)) throw new Error("dataset_not_reviewable");
        await client.query(
          "INSERT INTO rcls.training_dataset_reviews(dataset_id,reviewer_ref,reviewer_role,decision,rationale) VALUES ($1,$2,$3,$4,$5)",
          [input.datasetId,input.reviewerRef,input.reviewerRole,input.decision,input.rationale],
        );
        const { rows: latest } = await client.query(
          `SELECT DISTINCT ON (reviewer_role) reviewer_role,reviewer_ref,decision FROM rcls.training_dataset_reviews
           WHERE dataset_id=$1 ORDER BY reviewer_role,created_at DESC`,
          [input.datasetId],
        );
        const decisions = new Map(latest.map((row) => [row.reviewer_role,row.decision]));
        const next = input.decision === "reject" ? "revoked"
          : ["privacy_reviewer","clinical_reviewer","model_owner"].every((role) => decisions.get(role) === "approve") &&
            new Set(latest.filter((x)=>["privacy_reviewer","clinical_reviewer","model_owner"].includes(x.reviewer_role) && x.decision==="approve").map((x)=>x.reviewer_ref)).size === 3 ? "approved"
          : decisions.get("privacy_reviewer") === "approve" && decisions.get("clinical_reviewer") === "approve" ? "clinical_review"
          : decisions.get("privacy_reviewer") === "approve" ? "privacy_review" : "draft";
        await client.query(
          "UPDATE rcls.training_datasets SET status=$2,approved_at=CASE WHEN $2='approved' THEN now() ELSE NULL END,encrypted_content=CASE WHEN $2='revoked' THEN NULL ELSE encrypted_content END,encryption_iv=CASE WHEN $2='revoked' THEN NULL ELSE encryption_iv END,encryption_tag=CASE WHEN $2='revoked' THEN NULL ELSE encryption_tag END WHERE id=$1",
          [input.datasetId,next],
        );
        if (next === "revoked") {
          await client.query(
            "UPDATE rcls.training_runs SET status='blocked' WHERE dataset_id=$1 AND status IN ('planned','queued','running')",
            [input.datasetId],
          );
          await client.query(
            "UPDATE rcls.model_releases SET status='rolled_back' WHERE training_run_id IN (SELECT id FROM rcls.training_runs WHERE dataset_id=$1) AND status IN ('candidate','canary','active')",
            [input.datasetId],
          );
        }
        await client.query(
          "INSERT INTO rcls.audit_events(actor_ref,action,object_type,object_id,metadata) VALUES ($1,'training_dataset_reviewed','training_dataset',$2,$3::jsonb)",
          [input.reviewerRef,input.datasetId,JSON.stringify({ role:input.reviewerRole,decision:input.decision,status:next })],
        );
        await client.query("COMMIT");
        return { datasetId:input.datasetId,status:next };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },

    async getApprovedTrainingDataset(datasetId,tenantId) {
      return tenantTransaction(tenantId,async (db) => {
        const { rows } = await db.query(
          "SELECT id,version,manifest,content_sha256,encrypted_content,encryption_iv,encryption_tag,status FROM rcls.training_datasets WHERE id=$1 AND tenant_id=$2 AND status='approved'",
          [datasetId,tenantId],
        );
        return rows[0] || null;
      });
    },

    async listApprovedTrainingExamples(tenantId) {
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          `WITH latest AS (
             SELECT DISTINCT ON (user_ref_hash) user_ref_hash,granted,purpose
             FROM rcls.consent_records WHERE tenant_id=$1 AND purpose='model_training'
             ORDER BY user_ref_hash,recorded_at DESC
           )
           SELECT e.id,e.user_ref_hash,e.encrypted_payload,e.encryption_iv,e.encryption_tag,e.source_ref AS "sourceRef",
                  e.review_status AS "reviewStatus",latest.granted AS "trainingConsent"
           FROM rcls.training_examples e JOIN latest ON latest.user_ref_hash=e.user_ref_hash
           WHERE e.tenant_id=$1 AND e.review_status='approved' AND latest.granted=true AND e.expires_at>now() AND e.encrypted_payload IS NOT NULL`,
          [tenantId],
        );
        return rows;
      });
    },
  };
}
