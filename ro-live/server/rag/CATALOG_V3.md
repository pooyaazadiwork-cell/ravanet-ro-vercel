# Ro Knowledge Catalog — v3 research expansion

## Corpus
- Existing corpus: 127 chunks.
- New evidence-informed additions: 37 chunks.
- Expected total: 164 chunks (runtime loader deduplicates stable IDs).
- New domains: foundations, CBT, anxiety, mood, OCD, trauma, safety, substance use, relationships, skills, sleep.
- New source registry: 14 official/professional sources in sources_advanced.json.

## Core reference framework
APA evidence-based practice: research evidence + clinical expertise + client characteristics/culture/preferences.
WHO mhGAP 2023: evidence-based recommendations for priority mental, neurological and substance-use conditions.
NICE: depression NG222, anxiety/panic CG113, PTSD NG116, OCD CG31, self-harm NG225.
VA/DoD PTSD CPG 2023 and SAMHSA TIP 57 trauma-informed care.
WHO PM+ training manual 2025: competency and training requirements; not authorization for autonomous delivery.

## Export
Run `node ro-live/server/rag/export_arvan_kb.mjs` to produce topic-separated Markdown documents in `arvan-kb/`.

## Quality boundary
This is an evidence-informed educational corpus, not a validated clinical knowledge system. Do not claim superior therapeutic competence. A licensed professional review, multilingual validation, adversarial safety testing and outcome evaluation are required before clinical claims.
