function required(value, name) {
  if (!value) throw new TypeError(name + "_required");
}

export function createPostgresRclsRepository(pool) {
  required(pool?.connect, "postgres_pool");
  async function tenantTransaction(tenantId, fn) {
    required(tenantId, "tenant_id");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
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

    async recordConsent(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          "INSERT INTO rcls.consent_records (tenant_id,user_ref_hash,purpose,granted,policy_version) VALUES ($1,$2,$3,$4,$5) RETURNING id,purpose,granted,recorded_at",
          [input.tenantId,input.userRefHash,input.purpose,input.granted,input.policyVersion],
        );
        return rows[0];
      });
    },

    async insertObservation(input) {
      return tenantTransaction(input.tenantId, async (db) => {
        const { rows } = await db.query(
          `WITH active_consent AS (
             SELECT id FROM rcls.consent_records
             WHERE tenant_id=$1 AND user_ref_hash=$2 AND purpose=$3 AND granted=true AND revoked_at IS NULL
             ORDER BY recorded_at DESC LIMIT 1
           )
           INSERT INTO rcls.learning_observations
             (tenant_id,user_ref_hash,consent_record_id,observation_type,minimized_payload,source_event_hash,privacy_status,analysis_status)
           SELECT $1,$2,active_consent.id,'interaction_signal',$4::jsonb,$5,'passed','queued'
           FROM active_consent RETURNING id`,
          [input.tenantId,input.userRefHash,input.purpose,JSON.stringify(input.payload),input.sourceEventHash],
        );
        if (!rows[0]) {
          const error = new Error("consent_revoked_or_missing");
          error.code = "RCLS_CONSENT_REQUIRED";
          throw error;
        }
        return rows[0];
      });
    },

    async claimNextObservation(tenantId) {
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT id,tenant_id,user_ref_hash,minimized_payload,consent_record_id
           FROM rcls.learning_observations
           WHERE tenant_id=$1 AND analysis_status='queued' AND privacy_status='passed'
           ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`,
          [tenantId],
        );
        if (!rows[0]) return null;
        await db.query("UPDATE rcls.learning_observations SET analysis_status='processing' WHERE id=$1", [rows[0].id]);
        return rows[0];
      });
    },

    async finishObservation(id, tenantId, status) {
      if (!["processed","rejected","held"].includes(status)) throw new TypeError("invalid_observation_status");
      return tenantTransaction(tenantId, async (db) => {
        const { rows } = await db.query(
          "UPDATE rcls.learning_observations SET analysis_status=$3 WHERE id=$1 AND tenant_id=$2 RETURNING id",
          [id,tenantId,status],
        );
        if (!rows[0]) throw new Error("observation_not_found");
        return rows[0];
      });
    },

    async upsertCandidate(input) {
      const { rows } = await pool.query(
        `INSERT INTO rcls.learning_candidates (candidate_key,candidate_type,proposed_payload,provenance,confidence)
         VALUES ($1,$2,$3::jsonb,$4::jsonb,$5)
         ON CONFLICT (candidate_key) DO UPDATE SET candidate_key=EXCLUDED.candidate_key
         RETURNING id,candidate_key,status`,
        [input.candidateKey,input.candidateType,JSON.stringify(input.payload),JSON.stringify(input.provenance),input.payload?.weight ?? null],
      );
      return rows[0];
    },

    async getActiveReleaseId() {
      const { rows } = await pool.query(
        `SELECT r.id FROM rcls.knowledge_releases r
         JOIN LATERAL (SELECT status FROM rcls.knowledge_release_events e WHERE e.release_id=r.id ORDER BY created_at DESC LIMIT 1) state ON true
         WHERE state.status='active' ORDER BY r.created_at DESC LIMIT 1`,
      );
      return rows[0]?.id || null;
    },

    async createConflict(input) {
      if (!input.releaseId) return null;
      const { rows } = await pool.query(
        `INSERT INTO rcls.knowledge_conflicts
         (candidate_id,release_id,severity,conflict_type,claim_candidate,claim_reference,affected_chunk_ids,rationale)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,status,severity`,
        [input.candidateId,input.releaseId,input.severity,input.conflict_type,input.claim_candidate,input.claim_reference,input.affected_chunk_ids || [],input.rationale],
      );
      return rows[0];
    },

    async listAdminQueue({ status = "open", limit = 50 } = {}) {
      const { rows } = await pool.query(
        `SELECT c.id,c.severity,c.conflict_type,c.claim_candidate,c.claim_reference,c.affected_chunk_ids,c.rationale,c.status,c.created_at,
                lc.id AS candidate_id,lc.proposed_payload,lc.provenance
         FROM rcls.knowledge_conflicts c JOIN rcls.learning_candidates lc ON lc.id=c.candidate_id
         WHERE ($1='all' OR c.status=$1) ORDER BY CASE c.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'review' THEN 2 ELSE 3 END,c.created_at
         LIMIT $2`,
        [status,Math.max(1,Math.min(Number(limit)||50,100))],
      );
      return rows;
    },

    async decideConflict(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          "SELECT id,candidate_id,status FROM rcls.knowledge_conflicts WHERE id=$1 FOR UPDATE",
          [input.conflictId],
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
        await client.query("COMMIT");
        return { decisionId: decisionRows[0].id, status };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    },
  };
}
