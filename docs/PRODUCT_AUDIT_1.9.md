# Ravanet Product & Engineering Audit — Iteration 1.9

Date: 2026-12-21
Scope: repository ravanet-ro-vercel, including Vercel API, legacy Node gateway, static demo UI, RAG, safety, Telegram adapter, memory artifacts, tests and deployment configuration.
Method: source inspection followed by fixes on a dedicated branch. No production deployment, database migration or merge was performed.

## Executive finding

This repository is the Ro API/demo integration surface, not the complete Ravanet product. Its current user-facing UI is a static chat demo (ro-live/index.html and public/index.html); the five-section product experience (Home, My Journey, Talk to Ro, My Growth, My Space), progressive onboarding, journey engine, user-controlled memory center and growth timeline are not implemented here. They must be audited and developed in the actual web application repository before claiming product completeness.

## Confirmed findings

### Critical / high
1. Product-domain rules were duplicated across the primary Vercel API, Telegram and legacy gateway. The new Domain Guard was imported but not used by the primary API in the previous iteration; its regular expressions also contained malformed whitespace tokens. Fixed by repairing the classifier, wiring it into the primary API, Telegram and legacy gateway, and expanding regression tests.
2. The static demo silently fell back to a local canned-response engine whenever the API failed. This could misrepresent a local heuristic as the real Ro model and bypass product scope. Fixed: the demo now reports service unavailability and does not fabricate a model reply.
3. Telegram webhook accepted requests without verifying Telegram's secret token. Fixed: webhook now requires TELEGRAM_WEBHOOK_SECRET, compares it safely, limits message length, applies the same safety/domain policy, and uses bounded model timeouts/tokens. Existing Telegram setup must be updated before webhook traffic will work.
4. The legacy gateway accepted client-selected user/session IDs for memory, person, handoff and matching routes. These routes could expose or mutate another session's data. Disabled until server-verified identity and authorization exist.
5. The legacy JSON-file memory store is not a durable or secure Vercel memory source. The gateway no longer reads/writes it or auto-saves raw user messages. Persistent memory remains off until verified account identity, explicit consent and PostgreSQL access are integrated.
6. Safety triage missed some direct self-harm wording, counted assistant text in history as risk evidence, and did not handle explicit denial consistently. Repaired the runtime bug introduced during the partial edit, added direct self-harm patterns, explicit-negation handling and user-turn-only history counting, plus tests. This remains heuristic triage and requires expert review and red-team evaluation.
7. Public health endpoint exposed unnecessary environment/model details and wildcard CORS. Reduced output to safe health indicators.
8. Legacy gateway silently defaulted to an OpenAI-compatible URL/model when env configuration was missing. Removed provider/model defaults; explicit current configuration is now required. No model ID is changed by this iteration.
9. CI previously ran only for pull requests targeting main; stacked feature branches could skip tests. Workflow now runs for all PRs and relevant feature branch pushes.
10. API and gateway error paths had inconsistent or overly revealing behavior. The main Vercel API already redacts provider details; legacy gateway now uses generic upstream errors and bounded token configuration.

## Changes in this iteration

- Strict product-domain gate and expanded Persian test cases.
- Domain gate wired into Vercel chat, Telegram and legacy gateway.
- Core system prompt now explicitly restricts Ro to mental wellness, emotional awareness, self-understanding, relationships, coping skills and personal growth.
- Removed misleading local UI fallback.
- Telegram secret-token verification and safer webhook handling.
- Public health metadata minimization.
- Legacy unauthenticated memory/person/handoff/matching/session APIs disabled pending real authentication and authorization.
- Removed automatic raw-message persistence from the legacy gateway.
- Legacy gateway requires explicitly configured existing LLM provider/model; no silent model fallback.
- Bounded request history, output token policy and upstream timeout retained.
- Optional Upstash Redis distributed rate limiting added; without its URL/token, only best-effort per-instance limiting is active.
- CI trigger coverage expanded.
- Safety regression tests added for self-harm, imminent intent, negation and assistant-history false positives.

## Product architecture gap analysis

| Product concept | Current repo evidence | Status |
|---|---|---|
| Ro conversation | Vercel chat API + static demo | Partial |
| Strict mental-wellness domain | Prompt + server-side classifier | Improved; needs live eval |
| Safety & crisis routing | Regex rules and canned pathways | Partial; needs expert validation |
| Product knowledge/RAG | Lexical chunk retrieval | Implemented baseline; relevance eval needed |
| Conversation continuity | Bounded client history + session hints | Partial; client history is not authenticated |
| Progressive onboarding | Not present in this repo | Not implemented here |
| Home / personalized dashboard | Not present in this repo | Not implemented here |
| My Journey: Discover → Understand → Recognize → Build → Reflect | Concept exists in product requirements, no complete UI/engine here | Not implemented here |
| My Growth / timeline | Not present in this repo | Not implemented here |
| My Space / memory controls | Local demo memory helper only; server persistence disabled | Not production-ready |
| Cognitive second brain / graph | SQL design documents only | Not wired |
| Voice agent | No production voice pipeline in this repo | Future phase |
| Professional handoff / therapist matching | Legacy modules exist but unauthenticated routes disabled | Not production-ready |
| Personal assistant / integrations | Product concept only | Future phase |
| Growth intelligence | Not implemented in this repo | Future phase |
| AI evaluation | Offline heuristic scripts; no validated live-model benchmark | Partial |

## Required architecture decisions before persistent memory

1. Integrate the actual Ravanet web authentication/session verifier; never accept user_id as authority from the browser.
2. Confirm the production PostgreSQL schema, existing users identity mapping, ro_memory table, migration state, extensions and pgvector availability before applying any migration.
3. Use PostgreSQL as the single source of truth; no JSON-file memory or browser-only localStorage as authoritative memory.
4. Require explicit, revocable consent. Separate user-stated facts, AI observations and professional information.
5. Keep inferred observations provisional until the user confirms them. Never automatically store crisis details, medication details or model-generated diagnoses.
6. Provide memory view, edit, per-item delete, export and full clear; enforce ownership server-side.
7. Retrieval must be scoped by authenticated user and consent; log access without retaining raw sensitive text.
8. Do not claim semantic retrieval until a real embedding model and vector index are configured and evaluated.

## Remaining release blockers

- Authenticated identity integration with the real web backend.
- Configure Upstash Redis credentials to activate shared distributed rate limiting; until then only best-effort per-instance limits apply. Additional abuse/cost controls remain a release blocker.
- Actual PostgreSQL integration and verified migration plan.
- Full web application repository audit and implementation of the five product areas.
- Live-model domain, safety, conversation-quality and refusal regression suite.
- Persian language red-team and professional clinical/safety review.
- Privacy policy, retention/deletion behavior and crisis-resource validation for launch jurisdictions.
- End-to-end, accessibility, responsive, performance and load testing.
- Operational monitoring, alerting, incident response and backup/restore verification.

## Quality and deployment status

The release scorecard and evidence requirements are maintained in docs/QUALITY_SCORECARD_2.0.md. No 100/100 score is claimed until every category is proven on the same immutable candidate.

- New deterministic tests are included in the repository test suite.
- GitHub Actions run was queued at the time of this report; no passing result is claimed until it completes.
- Vercel Preview was generated for the feature branch; generation is not proof of live model correctness.
- No production deploy, main-branch change, database migration or PR merge was performed.
- Current provider/model environment values must be preserved exactly; this iteration does not choose or replace the LLM.

## Additional fixes after the first audit

- Added a post-generation domain validator to stop clearly generated code or worked math from reaching the user; tests preserve valid coping exercises such as 4-7-8 breathing.
- Split minor-age context from abuse-risk blocking so a teenager asking for ordinary emotional support is not automatically refused; abuse indicators still route to protective guidance.
- Corrected evaluation configuration so live eval can only use the exact RO_LLM_API_KEY / RO_LLM_BASE_URL / RO_LLM_MODEL; no fallback model is silently substituted.
- Hardened client IP extraction for rate limiting by preferring x-real-ip and otherwise using the rightmost proxy-appended forwarded address.

## Additional repository discovery

- The public research mirror pooyaazadiwork-cell/ravanet-ro exists and contains older product/memory documentation; its source-of-truth file explicitly says ravanet-ro-vercel is the Vercel deployment source.
- That research mirror references a separate ravanet-web application as the production website/authentication/DB surface. ravanet-web is not accessible in the currently connected GitHub installation, so its auth, PostgreSQL integration and complete UI cannot yet be safely audited or implemented.
- The Vercel repository README and source-of-truth documentation are inconsistent about whether this repository is the whole product. The code tree itself contains the static Ro demo, not the full five-area Ravanet web application.

## Next implementation sequence

1. Finish this branch's CI and Preview regression tests.
2. Obtain and audit the actual Ravanet web/auth repository and database integration surface.
3. Implement verified identity + distributed rate limiting.
4. Integrate PostgreSQL consent/memory APIs using the real existing auth context.
5. Build Journey, Home, Growth and Space against the unified backend.
6. Add memory review/confirmation UI and auditable retrieval.
7. Build live model evaluation, voice, professional handoff and growth intelligence behind explicit feature gates.
8. Run the full release quality gate; target 100/100 only when every required test has evidence.
