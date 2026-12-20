-- Ravanet PostgreSQL Core v1
-- Apply with scripts/db-migrate.mjs. No user passwords or plaintext mental-health content are stored.
CREATE SCHEMA IF NOT EXISTS ro;
CREATE TABLE IF NOT EXISTS ro.schema_migrations (
  version TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ro.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_provider TEXT NOT NULL,
  auth_subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','deletion_pending','deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (auth_provider, auth_subject)
);

CREATE TABLE ro.user_profiles (
  user_id UUID PRIMARY KEY REFERENCES ro.users(id) ON DELETE CASCADE,
  display_name TEXT,
  locale TEXT NOT NULL DEFAULT 'fa-IR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ro.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('conversation_storage','memory_storage','personalization','therapist_handoff','research_analytics')),
  policy_version TEXT NOT NULL,
  granted BOOLEAN NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  CHECK ((granted AND revoked_at IS NULL) OR NOT granted OR revoked_at IS NOT NULL),
  UNIQUE (id,user_id)
);
CREATE INDEX consent_user_purpose_latest_idx ON ro.consent_records(user_id,purpose,captured_at DESC);

CREATE TABLE ro.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  title_ciphertext BYTEA,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (id,user_id)
);
CREATE INDEX conversations_user_updated_idx ON ro.conversations(user_id,updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE ro.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system','professional')),
  body_ciphertext BYTEA NOT NULL,
  encryption_key_version TEXT NOT NULL,
  safety_level SMALLINT NOT NULL DEFAULT 0 CHECK (safety_level BETWEEN 0 AND 4),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (id,user_id),
  FOREIGN KEY (conversation_id,user_id) REFERENCES ro.conversations(id,user_id) ON DELETE CASCADE
);
CREATE INDEX messages_conversation_created_idx ON ro.messages(conversation_id,created_at) WHERE deleted_at IS NULL;
CREATE INDEX messages_user_created_idx ON ro.messages(user_id,created_at DESC);

CREATE TABLE ro.memory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('user_reported_fact','ai_observation','professional_information','preference','goal')),
  content_ciphertext BYTEA NOT NULL,
  encryption_key_version TEXT NOT NULL,
  source_message_id UUID,
  confidence NUMERIC(4,3) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','rejected','deleted')),
  user_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  FOREIGN KEY (source_message_id,user_id) REFERENCES ro.messages(id,user_id) ON DELETE SET NULL (source_message_id)
);
CREATE INDEX memory_user_kind_status_idx ON ro.memory_items(user_id,kind,status,updated_at DESC);

CREATE TABLE ro.growth_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('reflection','exercise','goal','check_in','milestone')),
  payload_ciphertext BYTEA NOT NULL,
  encryption_key_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX growth_user_created_idx ON ro.growth_entries(user_id,created_at DESC);

CREATE TABLE ro.safety_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES ro.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('crisis_signal','self_harm_signal','harm_to_others_signal','abuse_signal','safety_boundary','human_support_offered')),
  severity SMALLINT NOT NULL CHECK (severity BETWEEN 0 AND 4),
  encrypted_context BYTEA,
  encryption_key_version TEXT,
  disposition TEXT NOT NULL DEFAULT 'unreviewed' CHECK (disposition IN ('unreviewed','human_support_offered','referred','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX safety_events_created_idx ON ro.safety_events(created_at DESC);
CREATE INDEX safety_events_user_created_idx ON ro.safety_events(user_id,created_at DESC);

CREATE TABLE ro.therapist_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT NOT NULL,
  public_bio TEXT,
  specialties TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{}',
  location_label TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected','suspended')),
  accepts_referrals BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX therapists_public_search_idx ON ro.therapist_profiles(verification_status,accepts_referrals);

CREATE TABLE ro.handoff_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  therapist_id UUID REFERENCES ro.therapist_profiles(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','consented','submitted','accepted','declined','cancelled','closed')),
  user_note_ciphertext BYTEA,
  encryption_key_version TEXT,
  consent_record_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (consent_record_id,user_id) REFERENCES ro.consent_records(id,user_id) ON DELETE RESTRICT
);
CREATE INDEX handoff_user_created_idx ON ro.handoff_requests(user_id,created_at DESC);

CREATE TABLE ro.audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id UUID REFERENCES ro.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_created_idx ON ro.audit_events(created_at DESC);

-- Per-user isolation. API code must set this value only after validating the signed
-- identity token, inside a transaction using SET LOCAL. Runtime role must not own
-- these tables and must not have BYPASSRLS.
CREATE OR REPLACE FUNCTION ro.current_user_id() RETURNS UUID
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT NULLIF(current_setting('ro.user_id', true), '')::uuid
$$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_profiles','consent_records','conversations','messages','memory_items','growth_entries','safety_events','handoff_requests']
  LOOP
    EXECUTE format('ALTER TABLE ro.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE ro.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY user_isolation ON ro.%I USING (user_id = ro.current_user_id()) WITH CHECK (user_id = ro.current_user_id())',t);
  END LOOP;
END $$;

ALTER TABLE ro.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_identity_isolation ON ro.users
  USING (id = ro.current_user_id()) WITH CHECK (id = ro.current_user_id());

-- Resolve/create the local user mapping only after the API has validated the
-- external provider's signed identity. The function owner is the table owner;
-- users intentionally does not FORCE RLS so this narrow function can resolve
-- identity before a per-user transaction context exists.
CREATE OR REPLACE FUNCTION ro.resolve_user_id(p_provider TEXT, p_subject TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, ro
AS $ro_fn$
DECLARE resolved_id UUID;
BEGIN
  IF p_provider IS NULL OR length(trim(p_provider)) NOT BETWEEN 1 AND 64
     OR p_subject IS NULL OR length(trim(p_subject)) NOT BETWEEN 1 AND 255 THEN
    RAISE EXCEPTION 'invalid_identity_mapping';
  END IF;
  INSERT INTO ro.users(auth_provider, auth_subject)
  VALUES (trim(p_provider), trim(p_subject))
  ON CONFLICT (auth_provider, auth_subject)
  DO UPDATE SET updated_at = now()
  RETURNING id INTO resolved_id;
  RETURN resolved_id;
END;
$ro_fn$;
REVOKE ALL ON FUNCTION ro.resolve_user_id(TEXT,TEXT) FROM PUBLIC;

ALTER TABLE ro.therapist_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY verified_therapists_read ON ro.therapist_profiles
  FOR SELECT USING (verification_status = 'verified' AND accepts_referrals = TRUE);

ALTER TABLE ro.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_owner_insert ON ro.audit_events
  FOR INSERT WITH CHECK (actor_user_id = ro.current_user_id());

