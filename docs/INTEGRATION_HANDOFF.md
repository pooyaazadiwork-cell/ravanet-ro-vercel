# Web/App Integration Handoff

This repository provides backend capabilities. The web/app repository must connect them through a trusted server adapter.

## Required server adapter
1. Verify the real login session/JWT with the identity provider.
2. Derive provider and stable subject from verified claims only.
3. Create a fresh request UUID and short-lived signed assertion with `RO_INTERNAL_AUTH_SECRET`.
4. Call the API server-to-server. Never expose the HMAC secret, database URL or encryption key to a browser.
5. Return only the minimum response fields needed by the signed-in user.

## API map
| Feature | Endpoint | Consent |
|---|---|---|
| Chat | `POST /api/chat-v2` | Conversation storage optional; memory context requires memory + personalization |
| Consent ledger | `GET/POST /api/consent` | No prior consent required to inspect or change decisions |
| Memory review | `GET/POST/PATCH/DELETE /api/memory` | Memory storage for writes/review; list/delete remain available |
| Growth | `GET/POST/PATCH/DELETE /api/growth` | Growth tracking; AI proposals also require personalization |
| Journeys | `GET/POST/PATCH /api/journey` | Journey tracking |
| Second Brain | `GET/POST/DELETE /api/brain` | Memory storage + personalization |
| Voice | Existing chat pipeline | Transcript follows conversation-storage consent; raw audio not stored |

## Identity assertion
Use the exact contract in `docs/CHAT_PIPELINE.md`. The adapter must include provider, stable subject, channel, requestId, issuedAt and optional conversationId. Do not accept these claims from browser JSON.

## Required UI work
- Consent settings and policy-version display.
- Memory review, edit, confirm/reject and delete.
- Growth goal and check-in screens.
- Journey catalog, step flow, pause/resume and encrypted reflection UI.
- Second Brain graph with user-created relationships and accessible list fallback.
- Voice microphone permission, visible recording state, stop control, speech recognition, speech synthesis, transcript correction and keyboard/accessibility alternatives.
- Account export/deletion and clear privacy controls.

## Blocker
The connected GitHub workspace currently exposes only the Ro deployment repository, not the separate Ravanet web/app repository. These UI and authentication changes cannot safely be implemented or tested until that repository is added to the GitHub connection.
