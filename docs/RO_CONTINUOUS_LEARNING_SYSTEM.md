# Ro Continuous Learning System (RCLS)

## Core promise
Learn from permitted product interactions without silently changing the released RAG, system prompt, safety policy or production model. All learning is a proposal until reviewed.

## Immutable invariants
1. Append-only knowledge: every release is immutable; improvements create a superseding version or overlay.
2. Explicit, revocable opt-in for quality analysis and separately for model training. Core service does not depend on consent.
3. Privacy first: redact identifiers, contact details, exact locations, secrets and unnecessary sensitive details before analysis. Prefer minimized derived features over raw transcripts.
4. Tenant isolation: raw conversations are never cross-user retrievable. Aggregates require cohort thresholds and privacy review.
5. Model outputs and user statements are candidate observations, never clinical truth.
6. Clinical, safety, treatment or guideline contradictions require admin triage and qualified clinician review.
7. Reproducibility: provenance, source versions, content hashes, prompts, model versions, evaluations and reviewer decisions are recorded.
8. Production only activates named immutable releases; rollback changes the active pointer to a previous approved release.

## Pipeline
A Capture: collect only events covered by explicit purpose-specific consent.
B Minimize: redact PII/secrets; crisis transcripts are excluded from training by default and may only enter restricted safety-quality review.
C Derive: model proposes structured observations (intent, failure/success pattern, retrieval gap, uncertainty, minimized evidence). Mark every output machine-generated.
D Compare: compare each claim against released RAG, approved overlays, source registry and safety policy. Labels: consistent, novel, possible_conflict, direct_conflict, insufficient_evidence, privacy_blocked.
E Triage: conflicts create admin tickets with candidate claim, affected chunk IDs, source versions, evidence grade, rationale, impact and reviewer questions.
F Human review: admin assigns a qualified clinician/privacy reviewer. They approve, reject, request evidence, revise or leave unresolved.
G Knowledge candidate: accepted material is appended to a new overlay version. Old files remain unchanged. Run retrieval, source-integrity, regression, safety, adversarial and clinician-reviewed golden tests.
H Dataset curation: opt-in, de-identified, quality-labelled examples only. Split by user, not message; deduplicate and prevent leakage; retain provenance and deletion lineage.
I Fine-tuning: provider-agnostic adapter; only after consent audit, dataset threshold, clinical/privacy approval, offline evaluation and cost approval.
J Release: shadow evaluation, clinician sign-off, staged canary, monitoring and rollback.

## Contradiction workflow
- Never auto-merge candidate claims into RAG.
- Severity: info, review, high, critical. Critical safety conflicts block release and notify admin.
- Admin issue includes claim pair, source URLs/versions, affected chunk IDs, counterevidence, confidence (not truth), impact scenario and decision log.
- Human outcomes: accept as new version, reject, request research, revise source, or unresolved.
- A source judged outdated is superseded by a new release; historical content remains immutable.

## What can be automated
Aggregate UX friction, unanswered topic clusters, retrieval misses, misunderstood intents, response preference signals and draft research tasks, only after consent/privacy gates. Retrieval ranking changes are evaluated offline only.

## Never automate
Diagnosis, suicide-risk prediction, treatment efficacy inference, clinical authority, safety threshold changes, medication advice, exposure/ERP, trauma processing, training directly on raw chats, silent RAG edits or production model deployment.

## RAG vs fine-tuning
RAG stores evolving, source-attributed knowledge. Fine-tuning is for stable response behavior: focused questions, calibrated uncertainty, non-sycophantic guidance, journey transitions and safe boundaries. New clinical facts belong in reviewed RAG releases, not weights.

## Initial stages
1 Data contracts, consent/privacy gates and append-only PostgreSQL schema.
2 Offline analysis jobs and admin review queue.
3 RAG manifests, contradiction detection and issue workflow.
4 Dataset curation/export with user-level splits and deletion lineage.
5 Provider-agnostic fine-tuning adapter and offline evaluation.
6 Admin-controlled canary, monitoring and rollback.

## Governance and KPIs
Appoint clinical safety lead, privacy owner and model release owner. Track opt-in/withdrawal propagation, PII leakage (target zero), source traceability, conflict detection quality, reviewer turnaround, RAG groundedness, safety regression, language/domain holdout performance and rollback time. Have qualified clinicians review the library and golden cases before clinical deployment.