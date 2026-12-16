# Phase 7 — Memory privacy

## Embeddings
Disabled. Current DeepSeek (Arvan) path has no embeddings. Ranking = Phase 5.

## User controls (ravanet-web)
- `GET /api/ro/memory` → items + `privacy.ltmEnabled`
- `POST /api/ro/memory/consent` `{ enabled: boolean }` — stop/start learning new LTM
- `POST /api/ro/memory/clear` — soft-delete all active items for user
- `DELETE /api/ro/memory/:id` — forget one item (`status=deleted`)
- `PATCH /api/ro/memory/:id` — mute / edit

UI: patient **حافظه رو** page — toggle learning, clear all, mute, forget.

## Therapist share
Unchanged: `preferences.shareMemory` (Records access tab). Separate from LTM on/off.
