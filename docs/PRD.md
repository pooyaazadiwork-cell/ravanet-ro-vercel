# Ravanet Product Requirements Document (PRD)

- **Product:** Ravanet / روانت
- **Document status:** Baseline product requirements; living document
- **Version:** 3.4
- **Date:** 2026-12-22
- **Owner:** Product owner / Ravanet team
- **Primary implementation repository represented here:** `ravanet-ro-vercel`
- **Important:** This PRD describes the intended product across repositories. This repository currently contains the Ro chat/backend foundations, not the complete web application.

## 1. Product vision

Ravanet is a privacy-conscious, AI-assisted personal growth and mental-wellness platform. It helps people understand themselves, recognize emotions and recurring thought/behavior patterns, practice useful skills, reflect on change over time, and reach qualified human support when appropriate.

Ravanet is not a generic chatbot, a diagnostic tool, a substitute for psychotherapy, or an autonomous clinical decision-maker. Its AI companion (Ro) should support user agency and reflection rather than create dependency.

## 2. Problem and user value

People often have fragmented access to self-reflection tools, emotional education, practical exercises and progress tracking. Generic chatbots may lack continuity, clear boundaries, consent controls and structured paths.

Ravanet should provide:
- A guided and understandable path from reflection to practical action.
- Contextual continuity that the user can inspect and control.
- A way to track personally chosen goals and progress without clinical scoring.
- Clear privacy and consent controls for every persistent data capability.
- A safe route to professional or emergency human support when needed.

## 3. Target users and primary jobs

### Primary user
An adult seeking self-understanding, emotional awareness, healthier thinking/behavior patterns or structured personal growth.

### Secondary users / future roles
- Licensed therapists or qualified professionals, if and when a professionally governed service is launched.
- Ravanet operations and support staff, with strictly role-based access.
- Administrators responsible for platform configuration, safety operations and service governance.

No professional marketplace, therapist access to personal records, or staff access to private reflections is implied by the current backend foundations. Such capabilities require separate requirements, legal review and explicit user permission.

### Core jobs to be done
1. Help me understand what I am feeling and what may be influencing it.
2. Help me notice recurring thoughts and behaviors without labeling or diagnosing me.
3. Give me a manageable exercise or next step I can choose to try.
4. Help me remember what I have learned and observe changes over time.
5. Let me control what is stored, remembered, linked, or used for personalization.
6. Help me find human support when an issue is beyond the product's role.

## 4. Product principles and non-goals

### Principles
- User agency, dignity, transparency and consent.
- Minimum necessary data collection and purpose-specific consent.
- Clear separation of user-reported facts, AI-generated observations and professional input.
- AI observations are tentative and must never be silently promoted to user facts.
- Safe, non-judgmental and culturally/linguistically appropriate Persian-first experience.
- Accessible alternatives for voice and graph-based interfaces.
- Existing configured LLM provider/model remains unchanged unless the product owner explicitly approves a change.

### Non-goals
- Clinical diagnosis, treatment prescription or medication advice.
- Replacing a therapist, physician or emergency service.
- General-purpose coding, mathematics, translation or unrestricted web-search assistant.
- Emotion or personality diagnosis from voice tone, facial features or other biometric inference.
- Automatic creation of personal goals or psychological conclusions without user review.
- Claims of clinical validation, continuous monitoring or guaranteed crisis detection without evidence.

## 5. Core product capabilities

### 5.1 Ro conversational companion
- Persian-first conversation for self-awareness, emotional understanding and personal growth.
- Bounded conversational context for continuity.
- Scope controls to redirect unrelated general-purpose requests.
- Safety assessment before persistence and model invocation where applicable.
- No fabricated identity, memory or user history.
- Preserve the currently configured LLM provider/model and server-side credentials.

**Acceptance criteria**
- A request outside product scope is redirected safely and consistently.
- Client-supplied identity, memory, model and token controls are not trusted.
- Safety-critical input is handled before normal generation/persistence.
- Responses do not diagnose, prescribe medication or encourage dependence.

### 5.2 Consent and privacy
- Separate, explicit consent purposes for conversation storage, memory storage, personalization, growth tracking and journey tracking.
- Users can inspect and change consent decisions.
- Missing consent defaults to denied.
- Revocation prevents future use for that purpose and is respected by relevant APIs.
- Privacy policy and consent policy versions are visible to the user.
- Account export and deletion must be available before broad public release.

**Acceptance criteria**
- No optional persistent feature operates without its relevant current consent.
- Consent changes are auditable without exposing private content.
- Revoked data is no longer used for the revoked purpose.
- Browser clients never receive internal HMAC secrets, DB URLs or encryption keys.

### 5.3 Personal memory / Second Brain
- Store only eligible, consented and encrypted memory records.
- Preserve provenance: user-reported, AI-proposed or professional-supplied.
- AI proposals remain pending until the user reviews and confirms them.
- User can inspect, edit, reject and delete memories.
- Retrieval is bounded, relevant and consent-gated.
- Graph relationships are user-curated; no automatic psychological inference.
- Elevated/blocked sensitivity records must not enter ordinary model context.

**Acceptance criteria**
- Unconfirmed or unknown-provenance memories are excluded from personalization context.
- Only active, confirmed, eligible memories are retrieved.
- Memory graph nodes and relationships are owned by the authenticated user.
- User can remove a memory and its links without affecting other users.

### 5.4 Guided growth journeys
Initial journeys:
1. Self-awareness.
2. Emotional awareness.
3. Thought-pattern awareness.

Each journey should have an introduction, user-controlled steps, reflection prompts, optional exercises, progress state, pause/resume and completion feedback. Content must be non-clinical and should not imply a diagnosis.

**Acceptance criteria**
- Journey progress is private, encrypted where stored, and requires journey-tracking consent.
- Users can pause or stop without penalty.
- Reflection is not shared with professionals or staff by default.
- The experience includes an accessible non-graphical/list alternative.

### 5.5 Personal growth goals and check-ins
- User-created goals and private progress check-ins.
- Optional self-described mood labels, without clinical scoring.
- AI suggestions only when the user has granted required growth and personalization consent.
- AI suggestions remain pending until user review.

**Acceptance criteria**
- The system never silently creates a goal for the user.
- No diagnosis or clinical score is inferred from check-ins.
- A user can view, edit and delete their own goals/check-ins.

### 5.6 Voice companion
- Voice is an alternative interface to the existing Ro conversation pipeline, not a separate AI identity.
- Explicit microphone permission and visible recording state.
- Start/stop controls, transcript review/correction and speech playback.
- Keyboard and accessible text alternatives.
- Raw audio is not stored by default.
- Transcript retention follows conversation-storage consent.
- No emotional inference from prosody or voice biometrics.

**Acceptance criteria**
- Users can clearly tell when recording is active.
- Recording can be stopped immediately.
- Users can correct or discard transcription before sending where technically feasible.
- Voice uses the existing configured model/provider.
- Device/browser compatibility is tested before claiming support.

### 5.7 Human support and escalation
- Present appropriate human/professional support options when user needs exceed product boundaries.
- Crisis handling prioritizes immediate human help and local emergency resources.
- For Iran, current documented escalation references include emergency medical services 115 and social emergency 123; displayed instructions must be verified before release.
- Do not claim guaranteed detection or 24/7 monitoring.

**Acceptance criteria**
- Crisis language is handled with clear, direct, compassionate guidance.
- The product does not delay urgent human support with a long chatbot flow.
- Escalation content is reviewed by qualified clinical/safety and local legal stakeholders.

## 6. Identity, roles and access

- Authentication must be verified by the web/app server using the actual identity provider/session.
- The server derives provider and stable subject from verified claims.
- The server signs short-lived identity assertions for backend APIs.
- Browser-supplied identity claims are never trusted.
- User data is owner-scoped with database-level row security.
- Any future staff/professional role requires least privilege, auditability and a separate permission model.
- No therapist or staff access to private user data is permitted by default.

## 7. Architecture and integration requirements

### Current backend API map
| Capability | Endpoint | Consent |
|---|---|---|
| Chat | `POST /api/chat-v2` | Conversation storage optional; memory context needs memory + personalization |
| Consent | `GET/POST /api/consent` | Available to inspect/change decisions |
| Memory | `GET/POST/PATCH/DELETE /api/memory` | Memory storage for writes/review |
| Growth | `GET/POST/PATCH/DELETE /api/growth` | Growth tracking; AI proposals also need personalization |
| Journeys | `GET/POST/PATCH /api/journey` | Journey tracking |
| Second Brain | `GET/POST/DELETE /api/brain` | Memory storage + personalization |
| Voice | Existing chat pipeline | Transcript follows conversation-storage consent |

### Data and deployment
- PostgreSQL 16 is the target database; Liara is the intended hosting platform.
- Database migrations must be applied and tested against a real provisioned Liara PostgreSQL instance before release.
- Separate migration-owner and least-privilege runtime credentials.
- Encryption keys and internal signing secrets remain server-side.
- Forced RLS and cross-user isolation must be verified with integration tests.
- Vercel Preview integration tests must run against a configured test deployment and test database.
- No Production deployment or branch merge is authorized by this document.

## 8. User experience requirements

The full web/app experience must include:
- Onboarding and clear product boundaries.
- Authentication and account recovery.
- Consent onboarding, policy version display and settings.
- Ro chat and conversation controls.
- Memory review and management.
- Growth goals and check-ins.
- Journey catalog, step flow, progress and pause/resume.
- Second Brain graph plus accessible list view.
- Voice interface and permissions.
- Privacy center with export, deletion and account controls.
- Human-support information and escalation surfaces.

Visual design should be calm, warm, accessible and non-clinical. Avoid presenting the AI as an authority over the user's identity or mental state.

## 9. Non-functional requirements

- **Security:** verified identity, server-only secrets, RLS, encryption at rest for sensitive content, rate limiting, origin checks and audit trails.
- **Privacy:** purpose limitation, data minimization, consent revocation, export/deletion and clear retention rules.
- **Reliability:** bounded requests, timeouts, idempotency where needed and safe error handling.
- **Performance:** responsive core chat and navigation; establish measurable latency budgets through real Preview/load testing.
- **Accessibility:** keyboard support, screen-reader labels, contrast, reduced-motion support and non-voice alternatives.
- **Localization:** Persian RTL first; dates, numerals and content reviewed for Persian UX.
- **Observability:** operational metrics without logging raw private conversations, memory content, secrets or raw audio.
- **Maintainability:** modular APIs and migrations, automated regression tests and documented rollback.

## 10. Safety, governance and quality gates

Before public release:
- Clinical/safety review of crisis flows and all psychoeducational journey content.
- Persian red-team review, including negation, idioms, slang, indirect crisis expressions and false-negative analysis.
- Legal/privacy review of consent, retention, export, deletion and professional-support claims.
- Security review of authentication adapter, RLS, encryption, key rotation and rate limits.
- Test account isolation and consent revocation end-to-end.
- Establish incident ownership and a documented escalation process.
- Do not market heuristic safety tests as clinical validation.

## 11. Delivery roadmap and current status

Status is evidence-based and distinguishes backend foundations from user-facing product completion.

| Workstream | Requirement | Status at 2026-12-22 |
|---|---|---|
| Product boundaries and conversation hardening | Scope, prompt/request hardening, regression tests | Backend foundation implemented; live Preview not verified |
| PostgreSQL data core | Identity, encrypted data, RLS, chat pipeline | Implemented in draft PRs; real Liara DB not provisioned |
| Platform/LLM adapter | Modular server-side adapter | Implemented in draft PR; existing provider/model preserved |
| Memory governance and extraction | Provenance, consent, review, bounded retrieval | Backend foundations implemented; UI and real DB integration pending |
| Growth engine | Goals and check-ins | Backend foundation implemented; test fix is a separate stacked PR |
| Journey engine | Guided journey persistence/API | Backend foundation implemented; content and UI require product/clinical review |
| Second Brain | User-curated memory graph | Backend foundation implemented; graph UI pending |
| Safety regression and voice contract | Regression coverage and integration specification | Backend tests/spec implemented; no real voice UI/STT/TTS |
| Consent API | Consent read/write/revocation API | Implemented in draft PR; end-to-end UI integration pending |
| Product PRD | Canonical requirements and acceptance criteria | This document |
| Web/app experience | Full UI, authentication adapter and user flows | Blocked: separate web/app repository not connected |
| Liara deployment | Real PostgreSQL setup, migrations and RLS smoke | Not started; awaiting user provisioning |
| Preview/E2E | Live integration with real test identity/database | Not run; `RO_PREVIEW_URL` not configured |
| Production readiness | Security, privacy, clinical/legal review and release gates | Not ready; no production release |

### PR references
- PR #3 — Product boundaries and safety hardening
- PR #4 — PostgreSQL data core
- PR #5 — Platform foundation
- PR #6 — Memory governance
- PR #7 — Memory extraction
- PR #8 — Memory context and personalization
- PR #9 — Growth Engine
- PR #10 — Growth Engine test repair
- PR #11 — Journey Engine
- PR #12 — Second Brain
- PR #13 — Safety regression and voice contract
- PR #14 — Consent API and integration handoff
- PR #15 — This PRD

All listed PRs are draft/unmerged at the time of this document. Their presence does not mean the features are deployed or available to end users.

## 12. Release definition of done

Ravanet is not considered production-ready until all of the following are true:
1. The full web/app repository is connected and the authenticated server adapter is implemented.
2. All user-facing flows in Section 8 are implemented and tested.
3. Liara PostgreSQL is provisioned; migrations are applied in order and verified.
4. RLS, encryption, consent enforcement, revocation, export and deletion pass end-to-end tests.
5. Preview integration tests pass against the real configured model path and test database.
6. Safety, clinical, privacy/legal and security reviews are completed and recorded.
7. Monitoring, incident response, backups and rollback are tested.
8. Product owner explicitly approves merging and Production deployment.

## 13. Open decisions

The following decisions require product-owner input or evidence before implementation/release:
- Final onboarding and account/auth provider.
- Data retention periods and deletion semantics, including backup expiry.
- Professional-support operating model, verification and liability boundaries.
- Journey content ownership and clinical review process.
- Voice STT/TTS provider and supported browser/device matrix (without changing the LLM provider/model).
- Launch geography, age policy and applicable legal requirements.
- Service-level targets and load expectations.

## 14. Change control

This PRD is the baseline for product scope and acceptance. Implementation details may evolve, but changes affecting user data, consent, clinical/safety boundaries, model/provider, professional access or Production release require explicit product-owner approval. Update this document when scope or status materially changes.
