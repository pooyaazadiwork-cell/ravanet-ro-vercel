-- Ravanet Data Core v2: cross-channel identity, turn idempotency, efficient context reads.
-- Immutable migration: never edit after applying to a shared database.

CREATE TABLE ro.user_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (length(trim(provider)) BETWEEN 1 AND 64),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 255),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(provider, subject),
  UNIQUE(id, user_id)
);
CREATE INDEX user_identities_user_idx ON ro.user_identities(user_id);

INSERT INTO ro.user_identities(user_id, provider, subject, is_primary)
SELECT id, auth_provider, auth_subject, TRUE
FROM ro.users
ON CONFLICT (provider, subject) DO NOTHING;

CREATE TABLE ro.conversation_turns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('web','app','telegram','voice','api')),
  external_message_id TEXT,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','generating','completed','failed')),
  assistant_message_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, request_id),
  FOREIGN KEY(conversation_id,user_id) REFERENCES ro.conversations(id,user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX conversation_turns_external_message_unique
  ON ro.conversation_turns(channel, external_message_id)
  WHERE external_message_id IS NOT NULL;
CREATE INDEX conversation_turns_user_created_idx
  ON ro.conversation_turns(user_id, created_at DESC);

ALTER TABLE ro.messages
  ADD COLUMN channel TEXT NOT NULL DEFAULT 'web'
    CHECK (channel IN ('web','app','telegram','voice','api')),
  ADD COLUMN external_message_id TEXT,
  ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX messages_external_channel_unique
  ON ro.messages(channel, external_message_id)
  WHERE external_message_id IS NOT NULL;
CREATE INDEX messages_conversation_recent_idx
  ON ro.messages(user_id, conversation_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE ro.conversation_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.conversation_turns FORCE ROW LEVEL SECURITY;
CREATE POLICY user_isolation ON ro.conversation_turns
  USING (user_id = ro.current_user_id())
  WITH CHECK (user_id = ro.current_user_id());

-- A single identity can be linked to an existing account only after the server
-- has independently verified control of both the current session and new identity.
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

  SELECT user_id INTO resolved_id
  FROM ro.user_identities
  WHERE provider = trim(p_provider) AND subject = trim(p_subject);

  IF resolved_id IS NOT NULL THEN RETURN resolved_id; END IF;

  INSERT INTO ro.users(auth_provider, auth_subject)
  VALUES (trim(p_provider), trim(p_subject))
  ON CONFLICT (auth_provider, auth_subject)
  DO UPDATE SET updated_at = now()
  RETURNING id INTO resolved_id;

  INSERT INTO ro.user_identities(user_id, provider, subject, is_primary)
  VALUES (resolved_id, trim(p_provider), trim(p_subject), TRUE)
  ON CONFLICT (provider, subject) DO UPDATE SET provider = EXCLUDED.provider
  RETURNING user_id INTO resolved_id;

  RETURN resolved_id;
END;
$ro_fn$;

CREATE OR REPLACE FUNCTION ro.link_verified_identity(
  p_existing_user_id UUID, p_provider TEXT, p_subject TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, ro
AS $link_fn$
DECLARE mapped_user_id UUID;
BEGIN
  IF p_existing_user_id IS NULL OR p_provider IS NULL
     OR length(trim(p_provider)) NOT BETWEEN 1 AND 64
     OR p_subject IS NULL OR length(trim(p_subject)) NOT BETWEEN 1 AND 255 THEN
    RAISE EXCEPTION 'invalid_identity_link';
  END IF;

  PERFORM 1 FROM ro.users WHERE id = p_existing_user_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'active_user_required'; END IF;

  SELECT user_id INTO mapped_user_id FROM ro.user_identities
  WHERE provider = trim(p_provider) AND subject = trim(p_subject);

  IF mapped_user_id IS NOT NULL AND mapped_user_id <> p_existing_user_id THEN
    RAISE EXCEPTION 'identity_already_linked';
  END IF;

  INSERT INTO ro.user_identities(user_id, provider, subject, is_primary)
  VALUES (p_existing_user_id, trim(p_provider), trim(p_subject), FALSE)
  ON CONFLICT (provider, subject) DO NOTHING;

  SELECT user_id INTO mapped_user_id FROM ro.user_identities
  WHERE provider = trim(p_provider) AND subject = trim(p_subject);
  IF mapped_user_id <> p_existing_user_id THEN RAISE EXCEPTION 'identity_link_conflict'; END IF;
  RETURN p_existing_user_id;
END;
$link_fn$;

REVOKE ALL ON FUNCTION ro.resolve_user_id(TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION ro.link_verified_identity(UUID,TEXT,TEXT) FROM PUBLIC;
