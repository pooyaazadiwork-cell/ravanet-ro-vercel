# Journey Engine 3.0

## Purpose
The Journey Engine provides short, structured, non-clinical self-development journeys. It supports self-awareness, emotional awareness and noticing thought patterns. It is not psychotherapy, diagnosis, crisis assessment or a substitute for professional care.

## Initial catalog
- `self_awareness_basics`: notice an experience, name feelings/needs, reflect on learning.
- `emotional_awareness`: identify an emotion, notice signals, consider a supportive response.
- `thought_patterns`: separate situation from interpretation and explore another possible view.

Content is curated in `ro-live/server/journey_catalog.mjs`. No LLM is called to invent therapeutic exercises or autonomously alter user progress.

## Persistence and privacy
- `journey_tracking` is a dedicated, affirmative consent purpose.
- User progress is isolated by PostgreSQL RLS.
- Optional free-text reflections are encrypted using the configured AES-256-GCM keyring.
- The API requires a signed server identity assertion, origin validation, rate limiting and no-store responses.
- Step events are sequential and validated against the journey catalog. A journey cannot be progressed while paused or abandoned.
- Listing progress remains available after consent revocation for user data control; new writes and status changes require current consent.
- Journey activity is not used as a clinical score.

## API surface
- `GET /api/journey?resource=catalog`: curated catalog.
- `GET /api/journey`: current user's journeys.
- `GET /api/journey?resource=events&journeyId=<uuid>`: event history, including decrypted user reflections.
- `POST /api/journey` with `{action:"start",journeyKey}`: start or return existing journey.
- `POST /api/journey` with `{action:"event",journeyId,stepKey,eventType,reflection?}`: record step completion, skip or reflection.
- `PATCH /api/journey` with `{action:"status",journeyId,status}`: pause, resume or abandon.

## Remaining integration
This PR adds backend capability only. The actual Ravanet web/app consent screen, journey UI, authenticated server adapter and end-to-end tests require the separate `ravanet-web` repository and a configured Preview identity gateway. No Liara database is created or migrated by this change, and no Production service is connected.
