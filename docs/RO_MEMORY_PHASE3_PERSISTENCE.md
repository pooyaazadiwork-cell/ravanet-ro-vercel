# Phase 3 — Persistence SSOT (Ravanet Liara Postgres)

**Commit target:** `ravanet-web` maps extended `ro_memory` columns + `ro_memory_links` + `ro_memory_consent`.  
**Model:** unchanged.  
**Chat extraction quality:** still heuristic (`learnFromUserTurn`); Phase 4 improves extraction.

## What changed
- `pg-store.mjs` load/save full cognitive fields
- `upsertRoMemory` / POST `ro-memory` write `memoryType`, `importance`, `status`, `tags`, `sensitivity`, …
- kind `emotion` mapped to PG-safe `other` + `memoryType=emotional` (avoids CHECK violation)
- soft delete sets `status=deleted`

## Apply order
1. Migration `006` already on DB (user confirmed OK)
2. Deploy `ravanet-web` with this Phase 3 code
3. No change required to DeepSeek / Ro model env

## Not done yet (later phases)
- LLM-based extraction
- Ranked retrieval into Ro prompt
- Embeddings / pgvector
- Ro Vercel `api/chat.js` reading Liara SSOT directly
