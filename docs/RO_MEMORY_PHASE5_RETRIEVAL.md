# Phase 5 — Ranked memory retrieval

## Web (`ravanet-web`)
- `rankMemoriesForPrompt` + `formatMemoryContextForPrompt` in `ro-memory-extract.mjs`
- `buildRoUpstreamBody` sends `memory` (ranked) + `memoryContext` string
- User message text stays clean (no double-inject)

## Ro (`api/chat.js` on Vercel)
- Accepts `memoryContext` or builds from `memory[]`
- Injects as extra **system** message (not diagnosis; use only if relevant)

## Ranking
importance ×0.45 + recency ×0.35 + token overlap ×0.2 (+ small kind boost)

## Still not semantic embeddings
Phase 6 optional: pgvector when extension enabled on Liara.
