# Ro Memory Architecture Audit — Phase 1 (locked baseline)

**Date:** 2026-12-15  
**Repo:** `pooyaazadiwork-cell/ravanet-ro`  
**Commit audited:** `720f975` (`fix(ro): raise max_tokens from 400/600 to 2000 for full replies`)  
**Model policy:** LLM model is **not** changed in this phase or by this document. Model remains whatever is set via env (`RO_LLM_MODEL` / deployment settings).  
**Scope:** Read-only analysis of real files. No behavior change in Phase 1 beyond adding this document.

---

## 1. Deployment surfaces (two stacks)

| Surface | Entry | Memory stack used |
|---------|--------|-------------------|
| **Vercel serverless** (typical live chat) | `api/chat.js` | **No** `memory_store.mjs`. Safety regex + system prompt + optional short history from client. Person hints are **ephemeral** (`inferPersonHints` on request history only). |
| **Full product server** | `ro-live/server/server.mjs` | Safety → Person (`Map`) → Memory (JSON file) → RAG (token) → LLM |

**Implication:** Upgrading only `ro-live/server/*` does **not** automatically upgrade the Vercel `api/chat.js` path. Cognitive memory work must either (a) wire Vercel to the full server, or (b) port memory APIs into the serverless path, or (c) use the website backend as SSOT and have both call it.

---

## 2. Frontend / client

| Path | Role |
|------|------|
| `ro-live/index.html` + `ro-live/js/app.js` | Demo UI |
| `ro-live/js/memory.js` | Client-side memory helpers (not authoritative server SSOT) |
| `ro-live/js/rag-lite.js` | Client-side lite RAG (demo) |
| `ro-live/js/engine.js` / `safety.js` | Client helpers |

Production user traffic for Ravanet site goes primarily through **ravanet-web** → Ro API URL, not necessarily this static `ro-live` UI.

---

## 3. Backend / LLM gateway (`ro-live/server/server.mjs`)

### Pipeline order (POST `/api/chat`)
1. Rate limit (IP, 60/min in-memory)
2. `assessSafety` → crisis / boundary short-circuit
3. `updateFormulation` + `updatePersonModel` (session maps)
4. Optional theme upsert into memory if consent
5. `buildMessages`: last 16 history turns + inject person + memory themes + RAG context into **user** message
6. `callLLM` with `system_prompt_v5.txt` as system role
7. `postFilter` on reply
8. Stream/JSON response

### Env (model untouched by us)
- `RO_LLM_API_KEY` / `OPENAI_API_KEY`
- `RO_LLM_BASE_URL` (default OpenAI-compatible)
- `RO_LLM_MODEL` (default string in code if unset; **deployment must keep current DeepSeek setting**)
- `RO_MAX_TOKENS` (default 2000 after 720f975)
- `PORT` (default 8787)

### Session identity
- `sessions` Map → formulation (`handoff.mjs`)
- `personSessions` Map → person model  
Both keyed by client-supplied session id (fallback `"default"`). **Lost on process restart.** Not the same as durable `user_id` in memory file.

---

## 4. Current memory system (`ro-live/server/memory_store.mjs`)

### Storage
- File: `ro-live/server/data/memory_store.json` (created on write)
- Shape per user key:
  ```json
  { "consent": false, "themes": [], "notes": [], "updatedAt": null }
  ```
- Key: `userId || "anon"` — **taken from request body**, not verified server auth in this module

### API surface (server.mjs)
| Method | Path | Behavior |
|--------|------|----------|
| POST | `/api/memory/consent` | `setConsent(user_id, consent)`; consent false clears themes/notes |
| (chat path) | upsert theme | `upsertMemory` when theme inferred / provided |
| clear | via `clearMemory` | themes/notes emptied; consent flag behavior depends on caller |

### What is stored
- **themes:** strings ≤120 chars, max 20, FIFO trim
- **notes:** field exists; little structured write path in core store
- **Not stored:** episodic events, confidence, importance, embeddings, relationships, source_message_id, event_time, memory_type taxonomy

### How memory enters the next turn
`formatMemoryForPrompt(userId)` → if consent and themes length:
```
حافظه موافقت‌شده کاربر (موضوعات):
- {last up to 8 themes}
```
Appended under `---` on the **user** payload (not a separate system channel).

### Gaps vs cognitive memory goals
| Capability | Status |
|------------|--------|
| Consent gate | Yes (file-level) |
| Cross-session themes | Yes **if same userId and durable disk** |
| Cross-session person model | **No** (RAM Map) |
| Semantic retrieval of memories | **No** (dump last themes) |
| Dedup / contradiction | Weak (exact theme string only) |
| AuthZ / IDOR protection | **Weak** (client-provided user_id) |
| Encryption at rest | **No** |
| Per-memory delete | **No** (only clear all themes) |
| Block clinical/crisis into LTM | Not systematic in extractor |

---

## 5. Person model (`ro-live/server/person_model.mjs`) — working memory lite

- `emptyPersonModel()` → style, topics, stressors, goals, avoid, relationship_to_ro, …
- `updatePersonModel(model, userText)` → regex/heuristic Iran-aware tags
- `formatPersonContext(model, form)` → short Persian bullet constraints for the model
- **Scope:** in-process only; not durable cognitive LTM

---

## 6. RAG (`ro-live/server/rag/retrieve.mjs`) — product knowledge, not user memory

- Chunks: policy, safety, clinical, skills, product, iran JSON files (~60+ chunks)
- Retrieval: normalize + token overlap scoring + intent gates (crisis/meds/skills/…)
- **Not** embedding / pgvector / Qdrant
- Injected via `formatContext` into same user extras block

Do not treat RAG score as “user semantic memory.”

---

## 7. Safety (`ro-live/server/safety_lib.mjs` + Vercel `api/chat.js`)

- Crisis / soft crisis / boundary / off-topic patterns
- `crisisReply`, `boundaryReply`, `postFilter`
- Vercel handler duplicates a thinner safety layer inline
- Safety must remain **first** in any future memory injection design

---

## 8. Handoff / matching

- `handoff.mjs`: formulation object + `buildHandoff`
- `matching.mjs` + `therapists.json`: sample matching
- Separate from durable user memory store

---

## 9. Parallel system: ravanet-web (out of this repo but critical)

Website backend maintains `roMemory`, consent/share flags, digests, care_links.  
**Today Ro engine JSON memory and web `roMemory` are not one SSOT.**  
Phase 2+ design must pick a single source of truth (recommended: authenticated server DB owned by platform, Ro reads via service API).

---

## 10. Security & privacy findings (memory-related)

1. **Client-supplied `user_id`** can read/write another user’s themes if guessed (IDOR risk on memory endpoints).
2. **CORS `*`** on full server broadens browser exposure.
3. **JSON file** on disk: no encryption, weak multi-instance story (Vercel serverless has ephemeral FS).
4. **Consent** exists but UX/API completeness differs between stacks.
5. **Crisis content** not explicitly excluded from theme upsert rules in all paths.

---

## 11. Testing present today

| Asset | Role |
|-------|------|
| `eval_iran20.mjs` / `eval_full.mjs` | Offline conversation quality / Iran scenarios |
| No automated suite | For store/retrieve/delete/consent isolation / IDOR |

Phase 8 will need synthetic multi-session memory tests.

---

## 12. Score anchor (pre-upgrade) — memory cognitive rubric /100

Locked from prior review against this commit:

| Criterion | Weight | Score |
|-----------|--------|------:|
| Memory Architecture | 15 | 5 |
| Memory Extraction | 10 | 4 |
| Semantic Retrieval | 15 | 3 |
| Episodic / Temporal | 10 | 3 |
| Association | 10 | 2 |
| Conversation Integration | 10 | 7 |
| Security & Privacy | 15 | 6 |
| Testing & Reliability | 10 | 5 |
| Scalability & Maintainability | 5 | 3 |
| **Total** | **100** | **38** |

---

## 13. Constraints for next phases (agreed)

- **Do not change LLM model id** unless owner explicitly requests.
- Prefer PostgreSQL + pgvector only when infra ready; no fake “semantic” layer.
- Keep Safety + system_prompt_v5 behavior.
- Feature-flag new memory path; Vercel production must not break on push without review.
- Baseline zip: `RAVANET_RO_BASELINE_720f975_*` in operator artifacts.

---

## 14. Phase 1 deliverable checklist

- [x] Document real files and functions
- [x] Clarify dual stack (Vercel vs ro-live server)
- [x] Map memory store shape and injection path
- [x] List security gaps without implementing fixes yet
- [x] Lock pre-score 38/100
- [x] No model change
- [x] No chat behavior change in this commit (docs only)
