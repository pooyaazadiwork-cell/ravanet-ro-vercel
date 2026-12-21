# Growth Engine API v1

Growth tracking is an opt-in, user-directed feature. It is not a treatment plan, diagnostic instrument, clinical score or engagement loop.

## Consent
- The API requires current affirmative `growth_tracking` consent before reading or writing goals/check-ins.
- AI-generated proposals additionally require `personalization` consent.
- Revoking growth consent blocks future reads and writes. The user must retain a separate data export/deletion route; this API currently supports explicit deletion while consent is active only.

## Endpoints
All requests require the same short-lived server-signed identity assertion used by chat and memory. The browser must never receive `RO_INTERNAL_AUTH_SECRET`.

- `GET /api/growth`: list goals; `includeArchived=true` includes archived entries.
- `POST /api/growth`: create a user-stated goal with `title`, optional `details`, optional ISO date `targetDate`.
- `PATCH /api/growth?id=UUID`: `{ "action":"status", "status":"active|paused|completed|archived" }`.
- `PATCH /api/growth?id=UUID`: pending proposal review via `{ "action":"confirm" }` or `{ "action":"reject" }`.
- `DELETE /api/growth?id=UUID`: permanently delete a goal and its check-ins.
- `POST /api/growth`: create a check-in with `{ "resource":"checkin", "goalId":UUID|null, "note":"...", "moodLabel":"very_low|low|neutral|good|very_good|not_sure"|null }`.
- `GET /api/growth?resource=checkins&goalId=UUID`: list check-ins.

## Data and safety
Goal titles, details and check-in notes are AES-256-GCM encrypted. RLS enforces user ownership. Goal status is user-controlled. Mood labels are optional self-descriptions, not scores or diagnoses. No LLM is called by this API and no goal is created from ordinary chat turns. AI proposals must be explicitly presented and approved by the user before activation. The web/app UX and consent-capture adapter are separate integration work and are not included in this repository.
