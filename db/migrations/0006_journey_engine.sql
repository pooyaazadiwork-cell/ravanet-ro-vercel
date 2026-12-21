-- Ravanet Journey Engine v1: user-controlled guided journeys and encrypted reflections.
ALTER TABLE ro.consent_records DROP CONSTRAINT consent_records_purpose_check;
ALTER TABLE ro.consent_records ADD CONSTRAINT consent_records_purpose_check
  CHECK (purpose IN ('conversation_storage','memory_storage','personalization','growth_tracking','journey_tracking','therapist_handoff','research_analytics'));

CREATE TABLE ro.user_journeys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  journey_key TEXT NOT NULL CHECK (journey_key IN ('self_awareness_basics','emotional_awareness','thought_patterns')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','abandoned')),
  current_step_key TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (id,user_id),
  UNIQUE (user_id,journey_key)
);
CREATE INDEX user_journeys_user_status_idx ON ro.user_journeys(user_id,status,updated_at DESC);

CREATE TABLE ro.journey_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  journey_id UUID NOT NULL,
  step_key TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('step_completed','step_skipped','reflection_saved')),
  reflection_ciphertext BYTEA,
  encryption_key_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (journey_id,user_id) REFERENCES ro.user_journeys(id,user_id) ON DELETE CASCADE,
  CHECK ((event_type='reflection_saved' AND reflection_ciphertext IS NOT NULL AND encryption_key_version IS NOT NULL)
      OR (event_type<>'reflection_saved' AND reflection_ciphertext IS NULL AND encryption_key_version IS NULL))
);
CREATE INDEX journey_events_user_created_idx ON ro.journey_events(user_id,created_at DESC);
CREATE INDEX journey_events_journey_step_idx ON ro.journey_events(journey_id,step_key,created_at DESC);

ALTER TABLE ro.user_journeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.user_journeys FORCE ROW LEVEL SECURITY;
CREATE POLICY user_journeys_isolation ON ro.user_journeys
  USING (user_id=ro.current_user_id()) WITH CHECK (user_id=ro.current_user_id());

ALTER TABLE ro.journey_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.journey_events FORCE ROW LEVEL SECURITY;
CREATE POLICY journey_events_isolation ON ro.journey_events
  USING (user_id=ro.current_user_id()) WITH CHECK (user_id=ro.current_user_id());

COMMENT ON TABLE ro.user_journeys IS 'User-controlled guided journey progress; not a clinical treatment or diagnosis.';
COMMENT ON TABLE ro.journey_events IS 'Private journey activity; optional free-text reflections are encrypted at rest.';
