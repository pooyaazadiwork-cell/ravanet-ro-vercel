# Ravanet backend architecture guardrails

## Architecture style
Use a modular monolith at the current scale: one deployable backend with explicit module boundaries. Do not split into microservices until operational needs justify the added failure modes and complexity.

## Dependency direction
- API/transport adapters: HTTP, Telegram, future app and voice adapters. They authenticate requests and translate transport payloads only.
- Application services: use-case orchestration, consent and policy decisions.
- Domain modules: conversation, identity, memory, safety, growth and professional handoff. Keep business rules independent of HTTP and PostgreSQL.
- Infrastructure adapters: PostgreSQL repositories, encryption, LLM client, rate limiter and external providers.
- Composition/configuration: environment parsing and dependency wiring.

Dependencies point inward. Domain code must not import Vercel request/response objects, pg, provider SDKs or environment variables. API handlers should remain thin.

## Database boundary
- PostgreSQL is the canonical persistence store.
- All access goes through server-side repositories and the shared database client.
- ro-live/server/config/database.mjs is the single source for connection configuration.
- DATABASE_TARGET is descriptive deployment metadata; application behavior is based on the PostgreSQL protocol.
- Keep migration credentials (DATABASE_URL) separate from runtime credentials (DATABASE_RUNTIME_URL).
- Do not pass raw SQL clients outside repository/application transaction boundaries.
- Use parameterized SQL, bounded queries, transactions for invariants, RLS as defense in depth, and explicit ownership constraints.
- Do not expose DB credentials or internal service secrets to browsers or mobile clients.

## LLM boundary
- LLM calls happen through a dedicated server-side adapter.
- The model receives only the minimum consented context required for the current use case.
- The model never receives database credentials or direct DB access.
- The model cannot grant consent, change identity ownership, perform account merges or invoke external side effects without a separately authorized application service.
- Keep the configured provider/model stable unless an explicit product decision approves a change.

## Security and privacy
- Validate authentication at the trusted edge; never trust user IDs or channel identities from unsigned client input.
- Enforce authorization and consent in application services and database policies.
- Encrypt sensitive content before persistence; keep encryption keys in a secret manager.
- Avoid logging message bodies, tokens, connection strings, encryption keys or personal data.
- Apply rate limits, request size limits, timeouts and safe error mapping at public boundaries.
- Treat memory as sensitive data: explicit consent, typed provenance, bounded retrieval, and user-facing review/correction/deletion controls before production enablement.
- Never silently merge identities by email, phone or display name.

## Quality gates
Every module should have:
1. a small public contract;
2. explicit input validation and safe error behavior;
3. unit tests for normal, invalid and boundary cases;
4. integration tests for persistence/security invariants;
5. structured operational logs that exclude sensitive payloads.

Use CI to run tests and syntax checks on every PR. Production deployment and schema changes require review and explicit approval. Prefer additive migrations; never rewrite a migration already applied to a real database.
