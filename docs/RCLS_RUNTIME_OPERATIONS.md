# RCLS Runtime Operations

## Scope and safety defaults

RCLS is implemented as an isolated service layer. It is **off by default** and does not change the Ro chat prompt, chat-model provider, model credentials, or production RAG corpus.

One RCLS runtime currently serves one configured tenant; deploy isolated RCLS runtimes/databases for separate tenants. The current Vercel gateway does not establish a verified authenticated user principal. Therefore chat capture is deliberately **not wired into /api/chat**. Do not pass a browser-supplied user ID, session ID, tenant ID, or user hash as proof of identity. The authenticated application backend must call the internal consent and capture services using its verified principal before any interaction is eligible for analysis.

No database migration has been run by this code change. Review and apply the SQL migration manually in a non-production Liara database first.

## Required configuration

Enable RCLS only after schema and secrets are configured:

- `RCLS_ENABLED=true`\n- `RCLS_TENANT_ID`: stable UUID for the single tenant served by this RCLS runtime. Admin queues, aggregates and training operations are scoped to this configured tenant.
- `DATABASE_URL`: dedicated PostgreSQL connection string for the RCLS service.
- `RCLS_IDENTITY_HMAC_KEY`: base64-encoded random 32-byte key. Used to create tenant-scoped pseudonymous user references from an authenticated subject. Keep it separate from the dataset encryption key and stable across deployments; rotation requires a planned identity/consent migration.
- `RCLS_ADMIN_TOKEN`: at least 32 random characters, paired with `RCLS_ADMIN_REF` (server-assigned reviewer identity).
- `RCLS_CLINICAL_REVIEW_TOKEN` and `RCLS_CLINICAL_REVIEWER_REF`: separate credential and server-bound identity for clinical reviewers.
- `RCLS_PRIVACY_REVIEW_TOKEN` and `RCLS_PRIVACY_REVIEWER_REF`: separate credential and server-bound identity for privacy reviewers.
- `RCLS_MODEL_OWNER_TOKEN` and `RCLS_MODEL_OWNER_REF`: separate credential and server-bound identity for model owners.\n- `RCLS_ADMIN_ORIGINS`: optional comma-separated exact browser origins allowed to call the admin API; requests without an Origin header are intended for trusted server-to-server use.
- `RCLS_DATASET_ENCRYPTION_KEY`: base64-encoded random 32-byte key. Required to encrypt curated examples and build an eligible encrypted fine-tuning dataset. Keep it separate from the identity HMAC key; rotation requires re-encryption.
- `RCLS_PG_SSL=true` only when the Liara PostgreSQL endpoint requires TLS and its certificate chain is trusted.

Optional model-assisted analysis uses a separate provider configuration:

- `RCLS_ANALYSIS_BASE_URL`
- `RCLS_ANALYSIS_MODEL`
- `RCLS_ANALYSIS_API_KEY`

These are independent RCLS analysis credentials. They transmit only minimized user text and bounded RAG excerpts to the selected provider; enable them only after reviewing provider retention, logging, and data-processing terms. They do not read or modify `RO_LLM_API_KEY`, `OPENAI_API_KEY`, `RO_LLM_BASE_URL`, or `RO_LLM_MODEL`. If the optional provider is absent or fails, deterministic signal extraction remains available.

The RAG overlay is disabled unless `RO_RAG_OVERLAY_PATH` points to an exported active release envelope. Do not set this path to a draft or unreviewed file.

## Database migration

Apply `ro-live/server/db/migrations/20261228_rcls_v1.sql` only after review. It creates an isolated `rcls` schema and does not alter existing product tables. It includes:
- purpose-specific append-only consent records;
- tenant-isolated observations and curated training examples;
- candidate and conflict queues;
- append-only knowledge release and review ledgers;
- encrypted dataset storage metadata and review gates;
- audit events and retention fields.

The bootstrap release contains no clinical overlay entries. Its purpose is to give every later conflict a release lineage.

## Internal service integration

The trusted backend must use the configured `RCLS_TENANT_ID` and:
1. Obtain the tenant and subject from verified authentication.
2. Call `consentService.record({ tenantId, authenticatedSubjectId, purpose, granted, policyVersion })`.
3. Capture only after explicit `quality_analysis` consent using `service.captureForSubject({ tenantId, authenticatedSubjectId, event })`; the HTTP bridge exposes the same flow at `POST /api/rcls/capture` once authentication is wired.
4. Keep `model_training` consent separate; `POST /api/rcls/training-example` accepts manually curated examples only after this separate consent. A quality-analysis opt-in is never sufficient for training.
5. Never send raw conversation history to the analyzer. The service stores only minimized user-message evidence, redacted contact details, and a one-way source hash. Crisis-language events and possible secrets are excluded from this pipeline.

Consent revocation is append-only. It blocks and redacts queued quality observations; redacts curated training examples; revokes encrypted datasets containing that subject's lineage; and flags associated model releases for rollback review. Provider-side model unlearning or actual production model rollback cannot be guaranteed by a database update and requires a separate provider/deployment action.

## Protected admin endpoints

All endpoints require `Authorization: Bearer <role-token>`. Tokens are separate by role and must not be sent to the browser. Reviewer identities are bound to server-side token configuration; client-supplied reviewer names are ignored. Provision distinct human identities for privacy, clinical and model-owner approvals. The reviewer reference is configured server-side beside each role token; client-supplied names are ignored.

- `GET /api/admin/rcls/conflicts?status=open`
- `GET /api/admin/rcls/candidates?status=proposed`\n- `GET /api/admin/rcls/aggregates?windowDays=30&minimumUsers=5`\n- `POST /api/admin/rcls/worker/aggregate` with `{ "windowDays": 30, "minimumUsers": 5 }`
- `POST /api/admin/rcls/worker/analyze` with `{ "limit": 3 }` (bounded to 5 observations per call)
- `POST /api/admin/rcls/worker/retention` (empty JSON body)
- `POST /api/admin/rcls/conflicts/{id}/decision`
- `POST /api/admin/rcls/candidates/{id}/decision`
- `POST /api/admin/rcls/releases`
- `POST /api/admin/rcls/releases/{id}/transition`
- `GET /api/admin/rcls/releases/active/export`
- `POST /api/admin/rcls/training/examples/{id}/review`
- `POST /api/admin/rcls/training/datasets/build`
- `POST /api/admin/rcls/training/datasets/{id}/review`
- `GET /api/admin/rcls/training/datasets/{id}/export` (model-owner token only)\n- `POST /api/admin/rcls/training/runs` (model-owner token only; requires a registered provider adapter)\n- `GET /api/admin/rcls/training/runs/{id}` (model-owner token only)\n- `POST /api/admin/rcls/training/runs/{id}/cancel` (model-owner token only)

Cross-user aggregation exposes only signal labels and counts after a minimum of five distinct users; no user hashes or raw text are included. Revocation/retention invalidates tenant aggregates for recomputation. Candidate claims, aggregate patterns and lexical conflict flags are proposals, not clinical conclusions. Conflict detection currently uses conservative lexical overlap and polarity signals; it can miss semantic contradictions and can produce false positives. A conflict always remains a human-review item.

## Knowledge release workflow

1. Admin/clinical reviewer drafts a versioned manifest with explicit source references and rationale.
2. A qualified clinical reviewer transitions it to approved.
3. Admin/model owner activates it.
4. Export the active envelope from the protected endpoint.
5. Place the envelope in a protected local deployment path and configure `RO_RAG_OVERLAY_PATH` to that file.
6. The overlay loader verifies active status and canonical SHA-256 before adding chunks. Existing RAG source files remain unchanged.

Activation does not edit the existing RAG corpus. Rollback is a new lifecycle event and a deployment configuration change, not a silent mutation of an old release.

## Training governance

Only human-curated examples with current `model_training` consent enter the training-example table. Individual examples are AES-256-GCM encrypted at rest. Each example requires distinct privacy and clinical reviewers. Dataset construction:
- excludes examples without current training consent and approval;
- excludes crisis or possible-secret content;
- deduplicates examples;
- splits by user reference to prevent cross-split leakage;
- requires at least 100 accepted examples from at least 20 distinct users by default, with non-empty train/validation/test splits;
- encrypts both example payloads and the resulting JSONL with AES-256-GCM before database persistence;
- requires distinct privacy, clinical, and model-owner approvals before export.

The provider adapter and training-run lifecycle are implemented, but no provider-specific fine-tuning adapter is registered in the current runtime. Therefore training-run endpoints return unavailable until a verified provider adapter is injected. No fine-tuning job is submitted automatically. Confirm that the selected AI provider supports fine-tuning, retention controls, deletion lineage, evaluation and rollback before implementing its adapter.

## Retention and operational checks

- minimized quality observations expire after 90 days;
- curated training examples expire after 180 days;
- the admin retention worker must be scheduled by the hosting platform or invoked operationally per tenant;
- revoked/expired user lineage invalidates encrypted datasets that include that user;
- model releases with revoked training lineage are flagged as rolled back in RCLS records, but provider-side rollback remains an operator action.

Before enabling RCLS in production, run the migration in staging, verify tenant-scope rejection for mismatched IDs, test all four role tokens, test consent grant/revoke propagation, verify the dataset encryption key backup/rotation procedure, configure a retention schedule, and complete security/privacy/clinical review.
