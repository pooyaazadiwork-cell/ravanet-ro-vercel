# RCLS Operations and Integration

## Runtime behavior

RCLS is disabled unless `RCLS_ENABLED=true`. Normal Ro chat requests, model routing and model credentials are not changed by the RCLS code path. User data is never captured by the chat handler implicitly.

User-facing RCLS routes require a trusted authentication verifier injected into `initializeRclsRuntime({ verifyPrincipal })`. The verifier must validate the actual login session/JWT and return `{ tenantId, authenticatedSubjectId }`. The route never trusts a body-supplied user ID, `session_id`, or caller-controlled header. The current Ro HTTP server calls `initializeRclsRuntime()` without a verifier, so user-facing RCLS routes intentionally return 503 until the real phone-login/JWT middleware is wired. Do not replace this with `payload.user_id`.

## User API

All routes require a verified principal belonging to the configured RCLS tenant.

- `GET /api/rcls/consent` — return purpose-specific consent history for the authenticated subject.
- `POST /api/rcls/consent` — body: `{"purpose":"quality_analysis","granted":true}`. Supported purposes: `quality_analysis`, `model_training`, `research`. Policy version is server-configured and not accepted from the client. Revocation is a new `granted:false` record.
- `POST /api/rcls/capture` — body: `{"messages":[...]}`. Accepts at most 40 messages. Only the latest four user messages are minimized; assistant messages are not persisted. Capture requires active `quality_analysis` consent and excludes crisis or secret-bearing events.
- `POST /api/rcls/training-example` — body: `{"input":"...","output":"...","sourceRef":"..." }`. Requires separate active `model_training` consent. Content is minimized, crisis/secret gated, encrypted at rest and held for independent privacy and clinical review. It is not automatically eligible for a training dataset.

## Admin API

Admin routes require role-specific Bearer tokens of at least 32 characters. Reviewer identity is taken from server configuration, never from request JSON.

| Route | Allowed role | Purpose |
|---|---|---|
| `GET /api/admin/rcls/conflicts` | configured reviewer | List knowledge conflicts |
| `GET /api/admin/rcls/candidates` | configured reviewer | List proposed observations |
| `GET /api/admin/rcls/aggregates` | admin, model_owner | Privacy-thresholded aggregate signals |
| `POST /api/admin/rcls/worker/analyze` | admin, model_owner | Process one consented observation |
| `POST /api/admin/rcls/worker/aggregate` | admin, model_owner | Build aggregate candidates |
| `POST /api/admin/rcls/worker/retention` | admin | Purge expired data and derived lineage |
| `POST /api/admin/rcls/candidates/:id/decision` | admin, clinical_reviewer, privacy_reviewer | Review a candidate |
| `POST /api/admin/rcls/conflicts/:id/decision` | admin, clinical_reviewer, privacy_reviewer | Review a possible RAG conflict |
| `GET /api/admin/rcls/training/examples` | privacy_reviewer, clinical_reviewer | Decrypt pending minimized examples for review |
| `POST /api/admin/rcls/training/examples/:id/review` | privacy_reviewer, clinical_reviewer | Record independent example review |
| `POST /api/admin/rcls/training/datasets/build` | admin | Build dataset after example approvals |
| `POST /api/admin/rcls/training/datasets/:id/review` | privacy_reviewer, clinical_reviewer, model_owner | Three-party dataset review |
| `GET /api/admin/rcls/training/datasets/:id/export` | model_owner | Export approved dataset after integrity check |
| `POST /api/admin/rcls/training/runs` | model_owner | Submit to a configured provider adapter |
| `GET /api/admin/rcls/training/runs/:id` | model_owner | Sync provider job status |
| `POST /api/admin/rcls/training/runs/:id/cancel` | model_owner | Cancel provider job |

Knowledge release endpoints are available under `/api/admin/rcls/releases`; each release is immutable. Activation requires clinical approval followed by a separate admin/model-owner action.

## Environment configuration

Required for runtime initialization:

- `RCLS_ENABLED=true`
- `DATABASE_URL`
- `RCLS_TENANT_ID` — UUID
- `RCLS_IDENTITY_HMAC_KEY` — base64-encoded key with at least 32 decoded bytes
- `RCLS_ADMIN_TOKEN` and `RCLS_ADMIN_REF`

Role credentials:
- `RCLS_CLINICAL_REVIEW_TOKEN`, `RCLS_CLINICAL_REVIEWER_REF`
- `RCLS_PRIVACY_REVIEW_TOKEN`, `RCLS_PRIVACY_REVIEWER_REF`
- `RCLS_MODEL_OWNER_TOKEN`, `RCLS_MODEL_OWNER_REF`

Optional:
- `RCLS_CONSENT_POLICY_VERSION` (default `rcls-consent-v1`)
- `RCLS_ADMIN_ORIGINS` — comma-separated exact browser origins
- `RCLS_PG_SSL=true` when required by the database provider
- `RCLS_ANALYSIS_BASE_URL`, `RCLS_ANALYSIS_MODEL`, `RCLS_ANALYSIS_API_KEY` — independent quality-analysis model credentials; do not reuse or modify Ro chat model keys
`RCLS_DATASET_ENCRYPTION_KEY` — base64-encoded 32-byte AES-256-GCM key; required before training-example submission, reviewer decryption, dataset building or export can operate.

Fine-tuning remains unavailable in the current HTTP runtime until a provider adapter is explicitly injected into `initializeRclsRuntime({trainingProviders})`. No ArvanCloud or other provider is assumed to support fine-tuning.

## Scheduled worker

The worker is an explicit one-shot command intended for Liara Cron or another trusted scheduler. It is not started inside the web server and does not run automatically.

- Analyze up to 10 queued observations by default: `RCLS_WORKER_ACTION=analyze node ro-live/server/rcls/worker.mjs`
- Build privacy-thresholded aggregates: `RCLS_WORKER_ACTION=aggregate node ro-live/server/rcls/worker.mjs`
- Run retention cleanup: `RCLS_WORKER_ACTION=retention node ro-live/server/rcls/worker.mjs`

For analysis, set `RCLS_WORKER_MAX_JOBS` (1–100). Aggregate runs accept `RCLS_AGGREGATE_WINDOW_DAYS` and `RCLS_AGGREGATE_MINIMUM_USERS`. Run retention daily and aggregate weekly; choose analysis cadence based on consented queue volume and model-provider budget. Use the same secret environment values as the RCLS backend; do not put credentials in command arguments or logs.

## Database and rollout

1. Review `ro-live/server/db/migrations/20261228_rcls_v1.sql` against the target PostgreSQL version.
2. Apply the migration only in a disposable staging database first. It creates a separate `rcls` schema and does not alter existing product tables.
3. Runtime checks required tables and a seven-column repository/schema contract; it remains unavailable if the migration is incomplete.
4. Wire the real phone-login/JWT verifier to `verifyPrincipal`; test tenant mismatch, unauthenticated requests, consent grant/revocation and deletion lineage.
5. Keep RCLS disabled in production until the consent UI presents the exact policy text/version and privacy/clinical owners approve retention and review operations.
6. Enable quality analysis only after auth/consent integration is verified. Training consent is separate and must never be inferred from quality-analysis consent.
7. Keep provider-assisted analysis off until its independent endpoint and key are configured. Rules-only analysis remains available.
8. Never auto-activate a knowledge release or model. Use shadow evaluation, clinician sign-off, canary and rollback procedures.

## Current boundary

The verified authentication bridge and user routes are implemented, but the current Ro HTTP server has no built-in authentication verifier and therefore does not activate user capture. This is deliberate: the existing chat payload's `user_id` and `session_id` are caller-controlled. No Liara migration has been executed and no production collection is enabled.
