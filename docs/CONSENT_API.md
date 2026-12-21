# Consent API

The consent ledger is now exposed through a trusted server-to-server API. The browser must never send a user UUID or receive `RO_INTERNAL_AUTH_SECRET`.

## Endpoints
- `GET /api/consent`: returns the latest decision for every known purpose. A purpose with no record is returned as `granted: false`.
- `POST /api/consent`: records a new explicit decision.

Example request body:
```json
{
  "purpose": "journey_tracking",
  "policyVersion": "consent-v1",
  "granted": true
}
```

Both endpoints require the same short-lived signed identity assertion as `/api/chat-v2`. The trusted web/app server must verify the real session first, then sign provider, subject, channel and request ID. All responses are `no-store`.

## Purposes
- `conversation_storage`: store chat transcript and continue conversation history.
- `memory_storage`: store/review long-term memory candidates.
- `personalization`: retrieve confirmed memories for contextual personalization and enable Second Brain graph.
- `growth_tracking`: store personal goals and check-ins.
- `journey_tracking`: store guided journey progress and encrypted reflections.
- `therapist_handoff`: consent to a future professional handoff flow.
- `research_analytics`: reserved for separately reviewed analytics.

A missing or revoked decision is false. Revoking a purpose closes earlier active grants and writes a new denied decision. The API never treats a missing row as consent.

## Required UI behavior
- Explain each purpose separately, with clear plain-language descriptions.
- Do not pre-check optional purposes or bundle unrelated purposes into one toggle.
- Record the exact policy version shown to the user.
- Show current state and allow revocation.
- Do not block ephemeral chat or crisis support when optional storage/personalization consent is declined.
- The web/app server must call this API; never call it with an unsigned browser identity.
