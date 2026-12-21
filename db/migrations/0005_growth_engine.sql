-- Ravanet Growth Engine v1: user-directed goals and private progress check-ins.
ALTER TABLE ro.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE ro.consent_records ADD CONSTRAINT consent_records_purpose_check
  CHECK (purpose IN ('conversation_storage','memory_storage','personalization','growth_tracking','therapist_handoff','research_analytics'));

CREATE TABLE ro.growth_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  title_ciphertext BYTEA NOT NULL,
  details_ciphertext BYTEA,
  encryption_key_version TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'user_stated' CHECK (origin IN ('user_stated','ai_suggestion')),
  review_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (review_status IN ('pending','confirmed','rejected')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','archived','rejected')),
  target_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (id,user_id),
  CHECK (origin <> 'ai_suggestion' OR review_status <> 'confirmed' OR status IN ('active','paused','completed','archived'))
);
CREATE INDEX growth_goals_user_status_idx ON ro.growth_goals(user_id,status,updated_at DESC);

CREATE TABLE ro.growth_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  goal_id UUID,
  note_ciphertext BYTEA NOT NULL,
  encryption_key_version TEXT NOT NULL,
  mood_label TEXT CHECK (mood_label IS NULL OR mood_label IN ('very_low','low','neutral','good','very_good','not_sure')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (goal_id,user_id) REFERENCES ro.growth_goals(id,user_id) ON DELETE CASCADE
);
CREATE INDEX growth_checkins_user_created_idx ON ro.growth_checkins(user_id,created_at DESC);
CREATE INDEX growth_checkins_goal_created_idx ON ro.growth_checkins(goal_id,created_at DESC);

ALTER TABLE ro.growth_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.growth_goals FORCE ROW LEVEL SECURITY;
CREATE POLICY growth_goals_user_isolation ON ro.growth_goals
  USING (user_id=ro.current_user_id()) WITH CHECK (user_id=ro.current_user_id());

ALTER TABLE ro.growth_checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.growth_checkins FORCE ROW LEVEL SECURITY;
CREATE POLICY growth_checkins_user_isolation ON ro.growth_checkins
  USING (user_id=ro.current_user_id()) WITH CHECK (user_id=ro.current_user_id());

COMMENT ON TABLE ro.growth_goals IS 'User-directed personal growth goals; AI proposals require explicit user review before activation.';
COMMENT ON TABLE ro.growth_checkins IS 'Private, encrypted user-authored progress reflections; never used as clinical scores.';
