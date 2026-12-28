# RAG Clinical Knowledge Expansion — v3

This branch expands Ro's educational knowledge corpus with 37 additional structured chunks grounded in WHO, NICE, APA, VA/DoD and SAMHSA public guidance.

## Design principles
- Evidence-based practice integrates research, practitioner expertise, and the person's preferences, culture and context.
- Chunks distinguish psychoeducation, low-risk self-reflection, safety boundaries and clinician-only interventions.
- Every new chunk has stable ID, domain, tags, source IDs, evidence level, intended use and exclusions.
- Original summaries are independently written; copyrighted manuals/articles are not copied wholesale.
- This is not clinical validation, and the corpus does not make Ro a therapist or a diagnostic system.

## Build Arvan Knowledge Base files
Run:
```bash
node ro-live/server/rag/export_arvan_kb.mjs
```
The script writes topic-separated Markdown files to `ro-live/server/rag/arvan-kb/`. Upload the Markdown files individually to Arvan Knowledge Base. Keep the source registry and index for version tracking.

## New sources
See `sources_advanced.json`. Official guidelines are cited per chunk. Re-check guideline versions before each corpus release.

## Current limits
- No paid embeddings are needed to build or export this corpus.
- Existing BM25 retrieval remains active.
- The Arvan managed Knowledge Base is not yet connected.
- All content requires review by a qualified mental-health professional before any clinical deployment.
