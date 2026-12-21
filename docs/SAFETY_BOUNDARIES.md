# Safety and clinical boundaries

## Current controls
- Heuristic safety assessment runs before persistence and before the LLM call for the immediate message.
- Method-seeking, imminent risk, self-harm ideation and harm-to-others cues can block exploratory model flow.
- Medication and diagnosis requests receive boundary responses; the model is not a prescriber or diagnostic service.
- Dependency cues are redirected toward human relationships rather than reinforced.
- The output post-filter blocks a small set of unsafe medication and diagnostic phrasings.
- Persian crisis routing includes emergency medical service 115 and social emergency 123.

## Limitations
These are deterministic heuristics and regression tests, not a clinically validated risk instrument. They can miss indirect, coded, multilingual or context-dependent risk and can produce false positives. The product must not display a risk score as a diagnosis or claim that a user is safe because no pattern matched.

## Required human review before public launch
1. Clinical and legal review of all crisis, minors, abuse, psychosis, dependency and medication copy.
2. Evaluation with consented, de-identified Persian test cases, including dialect, spelling variation, negation, quotations and third-person reports.
3. Documented escalation and incident-response ownership; no claim of 24/7 monitoring unless staffed.
4. Usability review of 115/123 availability and instructions for users outside Iran.
5. Independent red-team testing and a false-negative/false-positive release threshold.

## Release rule
Do not treat this PR's automated tests as clinical approval. The existing model/provider is unchanged; the tests validate only known deterministic behavior and ordering in the current API.
