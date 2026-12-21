# Ravanet Data Core

PostgreSQL is the canonical persistence layer for Ravanet. This directory is the versioned source of truth for the database schema; it is deliberately independent of any web frontend repository.

## What this is
- PostgreSQL schema and ordered SQL migrations.
- User identity mapping to an external authentication provider. **No passwords or auth tokens are stored here.**
- Consent ledger, conversations/messages, typed memory, growth goals/check-ins, guided journeys/events, user-curated memory graph links, legacy growth entries, safety events, therapist directory, handoff requests, and audit events.
- Per-user Row Level Security (RLS) as defense in depth.
- Application-layer encrypted payload columns for sensitive conversation, memory, growth, journey reflections, and handoff content.

## What this is not
- It does not create a live database or cloud account.
- It does not provide authentication by itself.
- It does not make unauthenticated chat persistent. Do not write user content until a trusted auth provider and consent flow are integrated.
- It does not make clinical/safety policy legally or clinically approved.

## Requirements
- PostgreSQL 15+ recommended.
- Node.js 18+.
- A dedicated migration/owner connection and a separate restricted runtime connection.
- A trusted authentication provider. Store its stable subject in `users.auth_subject`; never accept a user UUID supplied by the browser as identity.
- A managed secret/key service for application-layer encryption. Never commit database URLs or encryption keys.

## Local setup
1. Create an empty PostgreSQL database.
2. Set `DATABASE_URL` to the migration connection string.
3. Run `npm run db:migrate`.
4. Create the restricted `ro_runtime` role and apply `db/grants.example.sql` as the database owner.
5. Run `npm test`.

The runtime encryption helper is `db/crypto.mjs` and uses AES-256-GCM with a random nonce, authenticated tag, and key version. Inject a keyring from a secret manager using `RO_DATA_ENCRYPTION_KEYS`; retain old versions only as long as required to decrypt data during rotation. Never use the migration URL as the runtime URL.

The migration runner is intentionally fail-closed: it refuses to run without `DATABASE_URL`, uses a migration ledger, and rejects a changed checksum for an already-applied migration.

## Shared chat pipeline\n\nAll channels call the same server endpoint, `POST /api/chat-v2`; none connects to PostgreSQL directly. See `docs/CHAT_PIPELINE.md` for the signed identity contract, cross-channel identity linking, bounded context retrieval, idempotency and the request lifecycle. Migration `0002_shared_identity_and_turns.sql` adds the cross-channel identity map and turn ledger. Migration `0003_identity_link_tokens.sql` adds expiring, single-use account-link tokens.\n\n## Runtime security contract
- The migration/owner role is never used by the application.
- The runtime role must not own tables and must not have `BYPASSRLS`.
- Authenticate the user server-side; map the verified provider subject to `ro.users.id`.
- In every database transaction, set `SET LOCAL ro.user_id = '<verified UUID>'` before user-scoped queries.
- Never take `user_id` from request JSON, query strings, or browser state.
- RLS protects against accidental cross-user queries. Because a PostgreSQL custom setting is not itself a cryptographic identity, this pattern is **not** a substitute for trusted server authentication, parameterized SQL, restricted DB roles, and injection prevention.
- Keep therapist directory writes and operational review access in separate privileged server-only services; ordinary user sessions must not write therapist profiles or read audit/safety queues.
- Encrypt payloads in the application with `encryptSensitiveText` before insertion; decrypt only inside authorized server-side flows. The database stores ciphertext and a key version, not plaintext. Use authenticated encryption (for example AES-256-GCM) with keys from a secret manager/KMS, rotate by key version, and never reuse a nonce.
- Do not log plaintext message bodies, decrypted memories, tokens, or connection strings.

## Consent and memory rules
- A current affirmative `conversation_storage` consent is required before storing conversation content.
- A current affirmative `memory_storage` consent is required before creating memory items.\n- A separate affirmative `growth_tracking` consent is required before reading or writing growth goals/check-ins. AI-proposed goals additionally require `personalization` consent and remain pending until the user explicitly confirms them.\n- A separate affirmative `journey_tracking` consent is required before starting or changing guided journeys or saving reflections. Journey reflections are encrypted; journey content is non-clinical and does not produce diagnostic scores.\n- Growth check-ins are private self-reflections; optional mood labels are not clinical scores or diagnoses.
- Revocation stops future writes immediately. A deletion workflow must delete or crypto-shred existing content and record the completion.
- `user_reported_fact`, `ai_observation`, and `professional_information` are separate by design. AI observations are not facts or diagnoses.
- Memory retrieval must filter by owner, active status, expiry, consent, and user visibility. Do not silently infer a permanent memory from a single message.
- Crisis support must never depend on consent to storage, a paid tier, or memory being enabled.

## Data retention / deletion
Define and publish retention periods before launch. Support account export, correction, and deletion. Delete dependent rows with the user; operational backups require a separately documented expiry window. Safety-event retention needs a narrowly scoped, reviewed policy and must not become a general transcript archive.

## Migrations
Migrations are immutable after release. Add a new numbered file for every schema change. Never edit a migration that has been applied to a shared database.
\n\n## Growth Engine\nMigration `0005_growth_engine.sql` adds encrypted user-directed goals and check-ins. The authenticated API contract is documented in `docs/GROWTH_ENGINE.md`. The web/app consent UI and server-side identity adapter are not included in this repository and must be integrated before enabling the feature.\n\n\n## Journey Engine\nMigration `0006_journey_engine.sql` adds consent-gated user journey progress and encrypted reflection events. The initial catalog and API contract are documented in `docs/JOURNEY_ENGINE.md`. Web/app consent screens and the authenticated identity adapter remain an integration dependency.\n

## Second Brain
Migration `0007_memory_graph.sql` adds user-curated relationships between confirmed memories. Both `memory_storage` and `personalization` consent are required. See `docs/SECOND_BRAIN.md`; the web graph UI remains an integration dependency.
