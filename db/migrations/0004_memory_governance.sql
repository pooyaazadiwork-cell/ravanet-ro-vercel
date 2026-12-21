-- Ravanet Memory Governance v1
-- New memory candidates are never trusted or retrieved until the user reviews them.
ALTER TABLE ro.memory_items
  ADD COLUMN provenance TEXT NOT NULL DEFAULT 'unknown'
    CHECK (provenance IN ('unknown','user_reported','ai_observation','professional')),
  ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','confirmed','rejected')),
  ADD COLUMN sensitivity TEXT NOT NULL DEFAULT 'normal'
    CHECK (sensitivity IN ('normal','elevated','blocked')),
  ADD COLUMN source_channel TEXT
    CHECK (source_channel IS NULL OR source_channel IN ('web','app','telegram','voice','api')),
  ADD COLUMN consent_policy_version TEXT,
  ADD COLUMN confirmed_at TIMESTAMPTZ,
  ADD COLUMN rejected_at TIMESTAMPTZ,
  ADD COLUMN last_reviewed_at TIMESTAMPTZ;

-- Existing rows have unknown provenance and remain pending until reviewed.
UPDATE ro.memory_items
SET review_status='pending', user_confirmed=FALSE
WHERE provenance='unknown';

CREATE INDEX memory_review_queue_idx
  ON ro.memory_items(user_id,review_status,created_at DESC)
  WHERE status='active';

CREATE INDEX memory_confirmed_retrieval_idx
  ON ro.memory_items(user_id,updated_at DESC)
  WHERE status='active' AND review_status='confirmed' AND sensitivity='normal';

COMMENT ON COLUMN ro.memory_items.provenance IS
  'Origin of the content; AI observations are hypotheses, not user-reported facts.';
COMMENT ON COLUMN ro.memory_items.review_status IS
  'Only confirmed memories may be retrieved into model context.';
COMMENT ON COLUMN ro.memory_items.sensitivity IS
  'Blocked content must never enter long-term memory or model retrieval.';
