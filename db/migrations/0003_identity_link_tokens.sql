-- Ravanet Data Core v3: secure, single-use cross-channel account linking.
CREATE TABLE ro.identity_link_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES ro.users(id) ON DELETE CASCADE,
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX identity_link_tokens_user_created_idx
  ON ro.identity_link_tokens(user_id,created_at DESC);

ALTER TABLE ro.identity_link_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ro.identity_link_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY user_isolation ON ro.identity_link_tokens
  USING (user_id=ro.current_user_id())
  WITH CHECK (user_id=ro.current_user_id());

-- The raw token is never stored. Only its SHA-256 digest is passed to this
-- narrowly scoped SECURITY DEFINER function from the Telegram webhook adapter.
CREATE OR REPLACE FUNCTION ro.consume_identity_link_token(
  p_token_hash BYTEA, p_provider TEXT, p_subject TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, ro
AS $consume_fn$
DECLARE
  target_user UUID;
  existing_user UUID;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32
     OR p_provider IS NULL OR length(trim(p_provider)) NOT BETWEEN 1 AND 64
     OR p_subject IS NULL OR length(trim(p_subject)) NOT BETWEEN 1 AND 255 THEN
    RAISE EXCEPTION 'invalid_identity_link';
  END IF;

  SELECT user_id INTO target_user
  FROM ro.identity_link_tokens
  WHERE token_hash=p_token_hash
    AND consumed_at IS NULL
    AND expires_at > now()
  FOR UPDATE;

  IF target_user IS NULL THEN RAISE EXCEPTION 'identity_link_token_invalid_or_expired'; END IF;

  SELECT user_id INTO existing_user
  FROM ro.user_identities
  WHERE provider=trim(p_provider) AND subject=trim(p_subject);

  IF existing_user IS NOT NULL AND existing_user <> target_user THEN
    RAISE EXCEPTION 'identity_already_linked';
  END IF;

  INSERT INTO ro.user_identities(user_id,provider,subject,is_primary)
  VALUES(target_user,trim(p_provider),trim(p_subject),FALSE)
  ON CONFLICT(provider,subject) DO NOTHING;

  SELECT user_id INTO existing_user FROM ro.user_identities
  WHERE provider=trim(p_provider) AND subject=trim(p_subject);
  IF existing_user <> target_user THEN RAISE EXCEPTION 'identity_link_conflict'; END IF;

  UPDATE ro.identity_link_tokens SET consumed_at=now()
  WHERE token_hash=p_token_hash AND consumed_at IS NULL;

  RETURN target_user;
END;
$consume_fn$;
REVOKE ALL ON FUNCTION ro.consume_identity_link_token(BYTEA,TEXT,TEXT) FROM PUBLIC;
