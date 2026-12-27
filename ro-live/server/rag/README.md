# Ro Knowledge Base & Retrieval — v2.0

## Corpus
The live corpus contains **127 validated knowledge chunks** across policy, safety, clinical psychoeducation, CBT/core mechanisms, low-risk skills, product/handoff, Iran-context and evidence-informed content. Each chunk is independently addressable by a stable ID. Source references are checked against `sources.json`; CI fails if a referenced source is missing.

## Retrieval pipeline
1. Persian/Arabic text normalization (Arabic Yeh/Kaf, diacritics, ZWNJ and common plural/comparative suffixes).
2. Query expansion for common Persian clinical synonyms and colloquial expressions.
3. BM25 lexical retrieval with field boosts for title/tags and phrase matches.
4. Optional dense retrieval from a versioned embedding index.
5. Reciprocal Rank Fusion (RRF) for combining lexical and dense ranked lists.
6. Lightweight deterministic reranking and per-kind diversity limits.
7. Context assembly with source title, evidence level and use limitations.

The live fallback is BM25 and does not depend on a vector service. Dense retrieval is enabled only when all of the following are true: a valid `embeddings.json` exists, its corpus fingerprint matches the current knowledge files, its model matches `RO_EMBEDDINGS_MODEL`, at least 95% of chunks have valid vectors, and an embeddings endpoint is configured. If the endpoint is slow or unavailable, the request falls back to BM25.

## Files
- `chunks_policy.json`: role, response style and dependency boundaries
- `chunks_safety.json`: crisis, medication/diagnosis boundaries and safeguarding
- `chunks_clinical.json` / `chunks_core.json`: psychoeducation, CBT mechanisms and common patterns
- `chunks_skills.json`: optional low-risk self-help exercises
- `chunks_product.json`: referral, handoff and product guidance
- `chunks_iran.json`: context-sensitive material; never assume it applies to every user
- `chunks_evidence.json`: 25 additional evidence-informed chunks with intended use and exclusions
- `sources.json`: source registry and review notes
- `retrieve.mjs`: runtime retrieval, RRF, context formatting and diagnostics
- `build_embeddings.mjs`: reproducible offline/batch embedding ingestion
- `retrieval_eval.json` / `evaluate.mjs`: curated Persian retrieval smoke set and Hit@5/MRR report

## Build the optional semantic index
See [EMBEDDINGS_SETUP.md](./EMBEDDINGS_SETUP.md). The embeddings endpoint uses separate `RO_EMBEDDINGS_*` variables; it does not reuse, replace or modify the chat model's API key, model ID, base URL or request path.

## Quality gates
Run:
```bash
node --test ro-live/server/brain.test.mjs
node ro-live/server/rag/evaluate.mjs
node --check ro-live/server/rag/retrieve.mjs
node --check ro-live/server/rag/build_embeddings.mjs
```

The retrieval evaluation is an engineering smoke test, not a clinical validation or a measure of therapeutic efficacy. The corpus is educational synthesis and must be reviewed by qualified mental-health professionals before clinical use. Ro must not diagnose, prescribe, independently assess future suicide risk, deliver exposure/ERP/trauma-processing protocols or replace emergency or professional care.
