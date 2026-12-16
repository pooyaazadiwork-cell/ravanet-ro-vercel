# Phase 2 — Cognitive Memory Schema (SSOT on Ravanet Liara Postgres)

**Status:** Design + migration SQL delivered. **Not wired into chat path yet.**  
**Model policy:** LLM model unchanged.  
**Database:** Same Postgres as Ravanet web on Liara (`DATABASE_URL` of app `ravanet`).  
**Baseline table today:** `ro_memory` in `ravanet-web` migration `001_init.sql`.

---

## 1. Decision: one database, extend — do not fork

| Option | Verdict |
|--------|---------|
| Keep JSON `memory_store.json` in Ro process | Reject for production SSOT (ephemeral on serverless, no auth) |
| New separate DB only for Ro | Unnecessary cost/ops for now |
| **Extend Liara Postgres `ro_memory` + related tables** | **Accepted** |

User identity for memory **must** be `users.id` from Ravanet (server session / JWT), never a bare browser string.

---

## 2. Existing columns (keep compatible)

```text
ro_memory (
  id, user_id → users(id),
  kind IN (summary, preference, trigger, strength, goal, risk_flag, relationship, other),
  content, confidence, source, active, meta JSONB,
  created_at, updated_at
)
```

Web `pg-store` today maps: id, userId, kind, content, confidence, active.

---

## 3. Additive model (cognitive layers)

### 3.1 Column extensions on `ro_memory`

| Column | Type | Purpose |
|--------|------|---------|
| `memory_type` | TEXT | `episodic` \| `semantic` \| `emotional` \| `procedural` \| `working` \| `other` |
| `importance` | REAL | 0–1 ranking signal |
| `status` | TEXT | `active` \| `superseded` \| `expired` \| `deleted` |
| `event_time` | TIMESTAMPTZ | When the user event happened (if known) |
| `source_message_id` | TEXT | Optional FK-like id to `ro_messages.id` |
| `source_conversation_id` | TEXT | Optional `ro_conversations.id` |
| `tags` | TEXT[] | Semantic tags (not clinical diagnosis labels) |
| `consent_state` | TEXT | `granted` \| `denied` \| `unknown` at write time |
| `sensitivity` | TEXT | `normal` \| `elevated` \| `blocked` (blocked = must not LTM) |
| `expires_at` | TIMESTAMPTZ | Optional retention |
| `embedding` | vector (optional) | **Only if pgvector enabled** — Phase 6; column may be omitted until then |

**Mapping layers → fields**

| Cognitive layer | How stored |
|-----------------|------------|
| Episodic | `memory_type=episodic` + `event_time` + content narrative |
| Semantic | `memory_type=semantic` + stable facts/preferences (user-stated) |
| Emotional context | `memory_type=emotional` + content as **user-reported** feeling; never as diagnosis; `meta.valence` optional |
| Procedural | `memory_type=procedural` + preferred skills / what helped |
| Associative | Table `ro_memory_links` between two memory ids |
| Working | Short-lived: `memory_type=working` + short `expires_at` OR keep in session RAM only |

### 3.2 `ro_memory_links` (association graph-lite)

```text
id, from_memory_id, to_memory_id, relation TEXT, weight REAL, meta JSONB, created_at
```

Relations examples: `related_topic`, `same_period`, `precedes`, `contrasts` — **hypothesis grade**, not clinical causation.

### 3.3 Consent

Prefer existing `patient_private_data.preferences` JSON (`shareMemory`, etc.) on web.  
Optional mirror table `ro_memory_consent (user_id PK, ltm_enabled BOOL, updated_at)` for Ro service reads without loading full private blob.

### 3.4 What must NOT go into LTM automatically

- Active crisis method details  
- Medication doses / diagnosis labels invented by model  
- Content with `sensitivity=blocked`  
- Model-only inferences without user statement (`source` must distinguish `user_stated` vs `model_inferred`; inferred defaults to non-LTM or low confidence + review)

---

## 4. Retrieval contract (for Phase 5 — not implemented now)

Return max N (3–8) rows where `status=active` AND `active=true` AND `sensitivity != blocked`, ranked by:

`score ≈ importance * recency_decay * type_boost * tag_overlap`

No claim of semantic vector search until Phase 6 + real embeddings.

---

## 5. Migration file

See `docs/sql/006_ro_cognitive_memory.sql`.

**Apply on Liara Postgres** (Ravanet):

```bash
# from machine/console with DATABASE_URL
psql "$DATABASE_URL" -f docs/sql/006_ro_cognitive_memory.sql
```

Or copy the same file into `ravanet-web/source/db/migrations/006_ro_cognitive_memory.sql` and run:

```bash
node source/server/migrate-pg.mjs
```

Phase 2 does **not** auto-change web `pg-store` column mapping; that is Phase 3.

---

## 6. Out of scope this phase

- Chat injection changes  
- Extraction engine  
- Embedding backfill  
- Vercel `api/chat.js` behavior  
- Model id changes  

---

## 7. Rollback

```sql
-- soft rollback: stop writing new columns; old app ignores them
-- hard rollback only if needed:
-- DROP TABLE IF EXISTS ro_memory_links;
-- DROP TABLE IF EXISTS ro_memory_consent;
-- ALTER TABLE ro_memory DROP COLUMN IF EXISTS memory_type;
-- ... (see SQL file comments)
```
