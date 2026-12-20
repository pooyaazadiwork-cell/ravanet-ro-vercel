# Ravanet PostgreSQL model

## Core ownership
Every private row belongs to one `ro.users.id`. The external auth system is the authority for login; `auth_provider + auth_subject` is the stable mapping key. A browser-supplied UUID is never an identity credential.

## Data domains
| Domain | Tables | Purpose |
|---|---|---|
| Identity | users, user_profiles | External identity mapping and low-risk preferences |
| Consent | consent_records | Versioned, timestamped, revocable purposes |
| Conversation | conversations, messages | Optional encrypted history, only after opt-in |
| Personal memory | memory_items | Typed, user-visible and editable memory |
| Growth | growth_entries | Reflections, exercises, goals, check-ins and milestones |
| Safety | safety_events | Minimal structured safety events; no transcript by default |
| Professional support | therapist_profiles, handoff_requests | Verified directory and consented human handoff |
| Governance | audit_events, schema_migrations | Minimal audit trail and migration integrity |

## Relationships
- A user has one profile and many consents, conversations, memories, growth entries and handoff requests.
- A conversation owns messages; messages also carry user_id so RLS can enforce owner matching.
- A memory may reference its source message and is explicitly typed as user-reported, AI-observed, professional information, preference, or goal.
- A handoff request may reference a verified therapist and the consent record authorizing the handoff.
- Safety events retain structured severity/disposition; contextual text is encrypted and optional.

## Explicitly deferred
- Authentication provider integration (must be selected/confirmed).
- Encryption/KMS implementation and key rotation.
- API endpoints and frontend flows for consent, export, correction, memory review and deletion.
- Human therapist verification workflow and operational permissions.
- Clinical/legal approval and retention schedule.
- Live database deployment, backups, monitoring and disaster-recovery test.

These are intentionally not faked by the schema migration.

## Authentication and encryption boundary

The database does not authenticate end users. The API validates an external identity token, calls `ro.resolve_user_id(provider, subject)` using the verified claims, then opens a transaction with the returned internal UUID. The repository functions accept only that server-verified UUID. AES-256-GCM encryption is implemented in `db/crypto.mjs`; key material must be injected from a secret manager and never committed.\n