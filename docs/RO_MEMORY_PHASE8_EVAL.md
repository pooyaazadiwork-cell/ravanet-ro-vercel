# Phase 8 — Evaluation report (Ro cognitive memory)

**Date:** 2026-12-16  
**Chat model:** unchanged (DeepSeek path / Arvan)  
**Embeddings:** disabled (provider has no embed API)

## Automated offline suite
Location: `ravanet-web/source/server/ro-memory-eval.mjs`  
Run: `node source/server/ro-memory-eval.mjs` or `npm run test:memory` (prefix `source`)

Latest run: **7/7 passed**
- extract_self_test
- block_crisis
- block_meds
- extract_preference_goal
- rank_limits_and_excludes_report_only
- embeddings_disabled
- no_full_dump

## Rubric (honest product scores)

Scale notes: score reflects **implemented + tested** behavior only. Production clinical claims remain limited.

| Criterion | Weight | Before (baseline JSON themes) | After (Phases 1–7) | Notes |
|-----------|--------|-------------------------------|--------------------|-------|
| Architecture clarity | 10 | 4 | 8 | Dual web SSOT + Ro chat path documented |
| Persistence / SSOT | 15 | 3 | 12 | Postgres `ro_memory` + cognitive columns |
| Extraction quality | 15 | 4 | 10 | Rule-based; not LLM extraction; safe blocks |
| Retrieval quality | 15 | 3 | 10 | Ranked ≤6; no semantic vectors |
| Safety (crisis/meds/dx) | 15 | 6 | 12 | Block LTM + existing chat safety layer |
| Privacy / user control | 15 | 5 | 13 | List/mute/delete/clear/LTM consent |
| Testing & reliability | 10 | 2 | 7 | Offline suite; no full E2E in CI yet |
| Scalability | 5 | 2 | 3 | Per-user ≤40 items; no vector ANN |
| **Total** | **100** | **~29** | **~75** | Not “production complete” at 100 |

**Target 80:** close but not claimed. Gaps below.

## Still not Production-complete
1. No true semantic retrieval (no embedding provider).
2. Extraction is heuristic, not multi-turn clinical formulation.
3. No automated red-team / human clinical review pipeline.
4. Ro Vercel person model still partially separate from Liara SSOT.
5. Consent UI needs post-deploy product QA on Liara.
6. Monitoring/alerts on memory write rates not built.

## Deploy checklist (when you test)
1. Deploy `ravanet-web` main (memory phases).
2. `node source/server/migrate-pg.mjs` (006 + 007 optional columns).
3. Redeploy `ravanet-ro` (memoryContext system inject).
4. Patient: chat → Memory page → mute/delete/clear/LTM off.
5. Confirm crisis replies still from safety layer, not stored as LTM.

## Invariants still held
- Ro is not a therapist; no independent diagnosis/prescribe.
- Safety overrides normal chat.
- User can inspect and remove memory.
