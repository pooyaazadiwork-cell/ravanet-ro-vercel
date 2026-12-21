-- Run once as the database owner after creating the restricted runtime role.
-- Example role creation (set a strong password through your provider's secret UI):
-- CREATE ROLE ro_runtime LOGIN;
-- Do NOT grant SUPERUSER, CREATEDB, CREATEROLE, REPLICATION, or BYPASSRLS.
REVOKE ALL ON SCHEMA ro FROM PUBLIC;
GRANT USAGE ON SCHEMA ro TO ro_runtime;

-- Identity mapping is resolved only through this narrowly scoped function.
GRANT EXECUTE ON FUNCTION ro.resolve_user_id(TEXT,TEXT) TO ro_runtime;
-- Only the trusted backend may call this after verifying BOTH identities.
GRANT EXECUTE ON FUNCTION ro.link_verified_identity(UUID,TEXT,TEXT) TO ro_runtime;
GRANT EXECUTE ON FUNCTION ro.consume_identity_link_token(BYTEA,TEXT,TEXT) TO ro_runtime;
REVOKE ALL ON ro.users FROM ro_runtime;

-- User-scoped application tables: RLS remains enabled and forced.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  ro.user_profiles, ro.consent_records, ro.conversations, ro.messages,
  ro.memory_items, ro.growth_entries, ro.growth_goals, ro.growth_checkins, ro.user_journeys, ro.journey_events, ro.memory_links, ro.handoff_requests, ro.conversation_turns
TO ro_runtime;
GRANT INSERT ON ro.safety_events TO ro_runtime;
GRANT INSERT ON ro.identity_link_tokens TO ro_runtime;

-- Public directory is read-only to the runtime application role.
GRANT SELECT ON ro.therapist_profiles TO ro_runtime;

-- Audit events are append-only from the user-facing runtime.
GRANT INSERT ON ro.audit_events TO ro_runtime;
GRANT USAGE, SELECT ON SEQUENCE ro.audit_events_id_seq TO ro_runtime;

-- Never grant the runtime role access to schema_migrations or ownership of tables.
