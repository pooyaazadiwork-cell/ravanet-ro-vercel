# Phase 6 — Optional embeddings (honest semantic)

## What is real
- Vectors only if `MEMORY_EMBEDDINGS=1` and embedding HTTP API is configured
- Cosine similarity blended into ranking when both query + item vectors exist
- Storage: `ro_memory.embedding` JSONB (works on Liara without pgvector)

## Env (on ravanet-web / Liara)
```
MEMORY_EMBEDDINGS=1
MEMORY_EMBEDDING_BASE_URL=https://api.openai.com/v1   # or compatible
MEMORY_EMBEDDING_API_KEY=...
MEMORY_EMBEDDING_MODEL=text-embedding-3-small
```

Persian quality depends on the embedding model — evaluate before claiming production semantic search.

## What is NOT claimed
- No fake “vector search” without API
- Chat model (DeepSeek Flash etc.) is independent and unchanged
- pgvector extension optional later for SQL-side ANN at scale

## Migration
`007_ro_memory_embeddings.sql` via `node source/server/migrate-pg.mjs`

## Status (2026-12)
**Disabled in product path.** DeepSeek via Arvan has no embeddings. Code stubs remain; do not set MEMORY_EMBEDDINGS.

