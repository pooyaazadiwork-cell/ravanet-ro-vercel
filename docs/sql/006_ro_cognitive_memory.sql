-- 006_ro_cognitive_memory.sql
-- Ravanet Liara Postgres — cognitive memory extensions
-- Compatible with existing ro_memory from 001_init.sql
-- Safe to re-run (IF NOT EXISTS / guarded constraints)

-- ── consent mirror (optional fast path for Ro service) ───────────────
CREATE TABLE IF NOT EXISTS ro_memory_consent (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ltm_enabled   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  meta          JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- ── extend ro_memory ─────────────────────────────────────────────────
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS memory_type TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS importance REAL;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS event_time TIMESTAMPTZ;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS source_message_id TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS source_conversation_id TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS tags TEXT[];
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS consent_state TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS sensitivity TEXT;
ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- defaults for existing rows
UPDATE ro_memory SET memory_type = COALESCE(memory_type, 'other') WHERE memory_type IS NULL;
UPDATE ro_memory SET importance = COALESCE(importance, 0.5) WHERE importance IS NULL;
UPDATE ro_memory SET status = COALESCE(status, CASE WHEN active THEN 'active' ELSE 'deleted' END) WHERE status IS NULL;
UPDATE ro_memory SET tags = COALESCE(tags, '{}') WHERE tags IS NULL;
UPDATE ro_memory SET consent_state = COALESCE(consent_state, 'unknown') WHERE consent_state IS NULL;
UPDATE ro_memory SET sensitivity = COALESCE(sensitivity, 'normal') WHERE sensitivity IS NULL;

-- widen kind check to keep backward compat + allow future kinds via meta;
-- keep original CHECK by not dropping it; new taxonomy lives in memory_type.

CREATE INDEX IF NOT EXISTS idx_ro_memory_user_status
  ON ro_memory (user_id, status, active);

CREATE INDEX IF NOT EXISTS idx_ro_memory_user_type
  ON ro_memory (user_id, memory_type, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ro_memory_tags
  ON ro_memory USING GIN (tags);

CREATE INDEX IF NOT EXISTS idx_ro_memory_importance
  ON ro_memory (user_id, importance DESC)
  WHERE status = 'active' AND active = TRUE;

-- ── association links (graph-lite) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS ro_memory_links (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_memory_id  TEXT NOT NULL REFERENCES ro_memory(id) ON DELETE CASCADE,
  to_memory_id    TEXT NOT NULL REFERENCES ro_memory(id) ON DELETE CASCADE,
  relation        TEXT NOT NULL DEFAULT 'related_topic',
  weight          REAL NOT NULL DEFAULT 0.5,
  meta            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ro_memory_links_no_self CHECK (from_memory_id <> to_memory_id)
);

CREATE INDEX IF NOT EXISTS idx_ro_memory_links_user
  ON ro_memory_links (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ro_memory_links_from
  ON ro_memory_links (from_memory_id);

CREATE INDEX IF NOT EXISTS idx_ro_memory_links_to
  ON ro_memory_links (to_memory_id);

-- ── optional: pgvector embedding column (skipped if extension missing) ──
-- Enable manually on Liara when ready for Phase 6:
--   CREATE EXTENSION IF NOT EXISTS vector;
--   ALTER TABLE ro_memory ADD COLUMN IF NOT EXISTS embedding vector(1536);
-- Do NOT pretend keyword search is vector search.

COMMENT ON COLUMN ro_memory.memory_type IS 'episodic|semantic|emotional|procedural|working|other';
COMMENT ON COLUMN ro_memory.sensitivity IS 'normal|elevated|blocked — blocked must not enter LTM prompts';
COMMENT ON TABLE ro_memory_links IS 'Non-clinical association hypotheses between memories';
