# Phase 4 — Memory Extraction Engine

**Implementation:** `ravanet-web/source/server/ro-memory-extract.mjs`  
**Wired from:** `learnFromUserTurn` in `index.mjs`  
**LLM model:** unchanged (extraction is rule-based, not a second model call)

## Rules
- Block LTM write for crisis / self-harm method, medication dosing, hard diagnosis language
- Extract candidates: preference, goal, trigger, strength, relationship, condensed summary
- Each candidate carries confidence, importance, tags
- Affect pattern ledger remains report-oriented (`report_only` tag, elevated sensitivity)

## Tests (synthetic)
`selfTestExtract()` covers preference keep, crisis block, meds block, work+anger extract.

## Next
Phase 5: ranked retrieval into Ro prompt (limited 3–8 items, no full dump).
