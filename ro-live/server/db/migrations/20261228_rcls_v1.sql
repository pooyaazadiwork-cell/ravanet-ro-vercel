-- RCLS v1 isolated PostgreSQL schema. No existing product tables are altered.
-- Consent is purpose-specific and append-only. A revocation is a new granted=false row.
BEGIN;
CREATE SCHEMA IF NOT EXISTS rcls;

CREATE TABLE IF NOT EXISTS rcls.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_ref_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('quality_analysis','model_training','research')),
  granted BOOLEAN NOT NULL,
  policy_version TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS consent_lookup_idx ON rcls.consent_records(tenant_id,user_ref_hash,purpose,recorded_at DESC);

CREATE TABLE IF NOT EXISTS rcls.auth_nonces (
  tenant_id UUID NOT NULL,
  nonce TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,nonce)
);
CREATE INDEX IF NOT EXISTS auth_nonces_expiry_idx ON rcls.auth_nonces(expires_at);

CREATE TABLE IF NOT EXISTS rcls.learning_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_ref_hash TEXT NOT NULL,
  consent_record_id UUID NOT NULL REFERENCES rcls.consent_records(id),
  purpose TEXT NOT NULL DEFAULT 'quality_analysis' CHECK (purpose IN ('quality_analysis')),
  observation_type TEXT NOT NULL DEFAULT 'conversation',
  minimized_payload JSONB NOT NULL,
  source_event_hash TEXT,
  privacy_status TEXT NOT NULL DEFAULT 'passed' CHECK (privacy_status IN ('pending','passed','blocked','redacted')),
  analysis_status TEXT NOT NULL DEFAULT 'queued' CHECK (analysis_status IN ('queued','processing','processed','rejected','held')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  processing_started_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '90 days')
);
CREATE INDEX IF NOT EXISTS observation_queue_idx ON rcls.learning_observations(tenant_id,analysis_status,privacy_status,created_at);

CREATE TABLE IF NOT EXISTS rcls.knowledge_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version TEXT NOT NULL UNIQUE,
  parent_release_id UUID REFERENCES rcls.knowledge_releases(id),
  manifest JSONB NOT NULL,
  content_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','approved','active','retired','rejected')),
  created_by TEXT NOT NULL,
  approved_by TEXT,
  clinician_reviewed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '180 days'),
  approved_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS rcls.knowledge_release_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_id UUID NOT NULL REFERENCES rcls.knowledge_releases(id),
  status TEXT NOT NULL CHECK (status IN ('draft','review','approved','active','retired','rejected')),
  actor_ref TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('admin','clinical_reviewer','model_owner','system')),
  rationale TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS release_events_latest_idx ON rcls.knowledge_release_events(release_id,created_at DESC);

CREATE TABLE IF NOT EXISTS rcls.learning_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_ref_hash TEXT,
  candidate_key TEXT NOT NULL UNIQUE,
  candidate_type TEXT NOT NULL CHECK (candidate_type IN ('retrieval_gap','behavior_pattern','knowledge_claim','evaluation_case','training_example','user_correction','explicit_feedback','intent_signal','aggregate_pattern')),
  proposed_payload JSONB NOT NULL,
  provenance JSONB NOT NULL,
  confidence NUMERIC(5,4),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','triage','review','approved','rejected','superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL DEFAULT 'system'
);

CREATE TABLE IF NOT EXISTS rcls.knowledge_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_ref_hash TEXT,
  candidate_id UUID NOT NULL REFERENCES rcls.learning_candidates(id),
  release_id UUID NOT NULL REFERENCES rcls.knowledge_releases(id),
  severity TEXT NOT NULL CHECK (severity IN ('info','review','high','critical')),
  confidence NUMERIC(5,4),
  conflict_type TEXT NOT NULL CHECK (conflict_type IN ('possible_conflict','direct_conflict','outdated_source','scope_mismatch','insufficient_evidence')),
  claim_candidate TEXT NOT NULL,
  claim_reference TEXT NOT NULL,
  affected_chunk_ids TEXT[] NOT NULL DEFAULT '{}',
  source_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  rationale TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','in_review','resolved_accept_new_version','resolved_reject','unresolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS conflict_admin_queue_idx ON rcls.knowledge_conflicts(severity,status,created_at);

CREATE TABLE IF NOT EXISTS rcls.review_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID REFERENCES rcls.learning_candidates(id),
  conflict_id UUID REFERENCES rcls.knowledge_conflicts(id),
  reviewer_ref TEXT NOT NULL,
  reviewer_role TEXT NOT NULL CHECK (reviewer_role IN ('admin','clinical_reviewer','privacy_reviewer','model_owner')),
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject','request_evidence','revise','keep_unresolved')),
  rationale TEXT NOT NULL,
  evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (candidate_id IS NOT NULL OR conflict_id IS NOT NULL)
);

-- Only explicitly consented, human-curated examples can enter the training path.
CREATE TABLE IF NOT EXISTS rcls.training_examples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_ref_hash TEXT NOT NULL,
  consent_record_id UUID NOT NULL REFERENCES rcls.consent_records(id),
  encrypted_payload BYTEA,
  encryption_iv BYTEA,
  encryption_tag BYTEA,
  source_ref TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  reviewed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '180 days'),
  CHECK ((encrypted_payload IS NULL AND encryption_iv IS NULL AND encryption_tag IS NULL)
      OR (encrypted_payload IS NOT NULL AND encryption_iv IS NOT NULL AND encryption_tag IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS training_examples_review_idx ON rcls.training_examples(tenant_id,review_status,created_at);

CREATE TABLE IF NOT EXISTS rcls.training_example_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  example_id UUID NOT NULL REFERENCES rcls.training_examples(id),
  reviewer_ref TEXT NOT NULL,
  reviewer_role TEXT NOT NULL CHECK (reviewer_role IN ('privacy_reviewer','clinical_reviewer')),
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  rationale TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_example_reviews_idx ON rcls.training_example_reviews(example_id,reviewer_role,created_at DESC);

CREATE TABLE IF NOT EXISTS rcls.training_datasets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  version TEXT NOT NULL UNIQUE,
  manifest JSONB NOT NULL,
  content_sha256 TEXT NOT NULL,
  consent_audit JSONB NOT NULL,
  split_strategy TEXT NOT NULL CHECK (split_strategy IN ('user_disjoint','time_based','other_reviewed')),
  status TEXT NOT NULL CHECK (status IN ('draft','privacy_review','clinical_review','approved','exported','revoked')),
  encrypted_content BYTEA,
  encryption_iv BYTEA,
  encryption_tag BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ,
  CHECK ((encrypted_content IS NULL AND encryption_iv IS NULL AND encryption_tag IS NULL)
      OR (encrypted_content IS NOT NULL AND encryption_iv IS NOT NULL AND encryption_tag IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS rcls.training_dataset_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id UUID NOT NULL REFERENCES rcls.training_datasets(id),
  reviewer_ref TEXT NOT NULL,
  reviewer_role TEXT NOT NULL CHECK (reviewer_role IN ('privacy_reviewer','clinical_reviewer','model_owner')),
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  rationale TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_dataset_reviews_idx ON rcls.training_dataset_reviews(dataset_id,reviewer_role,created_at DESC);
CREATE TABLE IF NOT EXISTS rcls.training_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id UUID NOT NULL REFERENCES rcls.training_datasets(id),
  provider TEXT NOT NULL,
  base_model TEXT NOT NULL,
  config JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned','queued','running','completed','failed','cancelled','blocked')),
  metrics JSONB,
  artifact_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS rcls.model_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  training_run_id UUID REFERENCES rcls.training_runs(id),
  model_version TEXT NOT NULL UNIQUE,
  evaluation_manifest JSONB NOT NULL,
  approval_record JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('candidate','canary','active','rolled_back','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS rcls.audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_ref TEXT NOT NULL,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  before_hash TEXT,
  after_hash TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_object_idx ON rcls.audit_events(object_type,object_id,created_at);

-- Tenant isolation for all rows containing user-linked content.
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['consent_records','auth_nonces','learning_observations','learning_candidates','knowledge_conflicts','training_examples','training_datasets'] LOOP
    EXECUTE format('ALTER TABLE rcls.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE rcls.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS consent_tenant_isolation ON rcls.consent_records;
CREATE POLICY consent_tenant_isolation ON rcls.consent_records
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS auth_nonces_tenant_isolation ON rcls.auth_nonces;
CREATE POLICY auth_nonces_tenant_isolation ON rcls.auth_nonces
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS observations_tenant_isolation ON rcls.learning_observations;
CREATE POLICY observations_tenant_isolation ON rcls.learning_observations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS training_examples_tenant_isolation ON rcls.training_examples;
CREATE POLICY training_examples_tenant_isolation ON rcls.training_examples
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS candidates_tenant_isolation ON rcls.learning_candidates;
CREATE POLICY candidates_tenant_isolation ON rcls.learning_candidates
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS conflicts_tenant_isolation ON rcls.knowledge_conflicts;
CREATE POLICY conflicts_tenant_isolation ON rcls.knowledge_conflicts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS training_datasets_tenant_isolation ON rcls.training_datasets;
CREATE POLICY training_datasets_tenant_isolation ON rcls.training_datasets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Bootstrap an immutable baseline release so conflict tickets always cite a release.
INSERT INTO rcls.knowledge_releases(version,manifest,content_sha256,status,created_by)
VALUES ('rcls-knowledge-v1.0.0','{"schemaVersion":1,"version":"rcls-knowledge-v1.0.0","entries":[],"bootstrap":true}'::jsonb,
'fedcfcd51adb1b0987cc3b39dcc5d7855098535b4487b1e4f12c19b2161ebc52','active','system')
ON CONFLICT (version) DO NOTHING;
INSERT INTO rcls.knowledge_release_events(release_id,status,actor_ref,actor_role,rationale)
SELECT id,'active','system','system','Bootstrap baseline; no clinical overlay content.'
FROM rcls.knowledge_releases WHERE version='rcls-knowledge-v1.0.0'
AND NOT EXISTS (SELECT 1 FROM rcls.knowledge_release_events e WHERE e.release_id=rcls.knowledge_releases.id);

CREATE OR REPLACE FUNCTION rcls.reject_immutable_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'RCLS immutable history: append a superseding version or event'; END;
$$;
DROP TRIGGER IF EXISTS immutable_release_history ON rcls.knowledge_releases;
CREATE TRIGGER immutable_release_history BEFORE UPDATE OR DELETE ON rcls.knowledge_releases FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_release_events ON rcls.knowledge_release_events;
CREATE TRIGGER immutable_release_events BEFORE UPDATE OR DELETE ON rcls.knowledge_release_events FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_audit_history ON rcls.audit_events;
CREATE TRIGGER immutable_audit_history BEFORE UPDATE OR DELETE ON rcls.audit_events FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_consent_history ON rcls.consent_records;
CREATE TRIGGER immutable_consent_history BEFORE UPDATE OR DELETE ON rcls.consent_records FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_review_decisions ON rcls.review_decisions;
CREATE TRIGGER immutable_review_decisions BEFORE UPDATE OR DELETE ON rcls.review_decisions FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_training_example_reviews ON rcls.training_example_reviews;
CREATE TRIGGER immutable_training_example_reviews BEFORE UPDATE OR DELETE ON rcls.training_example_reviews FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
DROP TRIGGER IF EXISTS immutable_training_dataset_reviews ON rcls.training_dataset_reviews;
CREATE TRIGGER immutable_training_dataset_reviews BEFORE UPDATE OR DELETE ON rcls.training_dataset_reviews FOR EACH ROW EXECUTE FUNCTION rcls.reject_immutable_mutation();
COMMIT;
