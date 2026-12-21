# Ravanet shared conversation pipeline

## The rule

Web, mobile, Telegram, voice and future clients do **not** connect to PostgreSQL directly. They call the same trusted backend pipeline. PostgreSQL is the canonical source of truth; the backend is the only component allowed to read/write it.

Endpoint: `POST /api/chat-v2`

The existing `/api/chat` endpoint is the legacy stateless path. Do not use it for new clients. Do not switch existing production clients until their authentication adapter can create signed assertions and the new endpoint has been configured and tested.

## One user across channels

The canonical internal key is `ro.users.id`. Each external login/channel identity maps to that key through `ro.user_identities`:

- Web identity: e.g. provider `supabase`, stable verified subject.
- App identity: same provider subject if the app uses the same account system.
- Telegram identity: provider `telegram`, verified Telegram user ID.
- Voice identity: the account identity established by its authenticated gateway.

A user who starts in Telegram and later uses the web is **not automatically the same person** merely because names, phone numbers or email strings match. The supported linking flow is: (1) while logged in to web/app, its trusted backend calls `POST /api/identity/link-token`; (2) the user receives a random one-time code valid for 10 minutes; (3) the user sends `/link CODE` to the Telegram bot; (4) Telegram's verified webhook consumes the hashed token and attaches the Telegram identity to the existing canonical account. The raw token is never stored. Never merge accounts by matching names, phone numbers or email strings.

Migration `0002_shared_identity_and_turns.sql` backfills the original provider/subject pairs into the shared identity map.

## Message lifecycle

1. The channel adapter authenticates the person:
   - Web/app: validate the real session/JWT on the server.
   - Telegram: validate Telegram's webhook secret and use the Telegram user ID from the verified update.
2. The adapter signs a short-lived identity assertion with `RO_INTERNAL_AUTH_SECRET`. The secret and signing code must exist only on trusted servers, never in browser/mobile code.
3. The adapter sends `POST /api/chat-v2` with the message and headers `X-RO-Identity`, `X-RO-Signature`.
4. The API verifies the HMAC and expiry, applies rate limit, crisis and product-scope checks.
5. In one short PostgreSQL transaction, the API:
   - resolves the external identity to the canonical user ID;
   - sets the RLS user context on that same connection;
   - checks storage consent;
   - creates/finds the conversation and idempotent turn;
   - stores the encrypted incoming message;
   - fetches only the latest 16 messages and up to 12 active memories (only if memory consent is active).
6. The transaction closes. The bounded context is decrypted in server memory and passed to the **existing configured LLM**. No full database export and no database connection is held open while waiting for the model.
7. The reply is filtered. A second short transaction stores the encrypted assistant reply and marks the turn complete.
8. The response returns to the same channel with `conversationId`; the channel adapter includes that ID in the next signed assertion to continue the same conversation.

The database is not called once per token. It is not queried repeatedly while the model generates. Model latency is usually the dominant part of this request; database work is bounded and performed before/after the model call.

## Privacy behavior

- Without affirmative `conversation_storage` consent, the user can still chat, but the turn is ephemeral: no transcript or long-term memory is written/read and no conversation ID is returned.
- Without `memory_storage` consent, chat history may be used (if conversation storage consent exists), but long-term memories are not retrieved or written.
- New memory candidates start as `pending`; only a deliberate user confirmation makes them eligible for retrieval. AI observations retain their provenance label and are never presented as user-reported facts.
- The authenticated `GET/POST/PATCH/DELETE /api/memory` endpoint supports listing, proposing, confirming/rejecting, editing and hard-deleting memory items. Listing/deletion remain available after consent revocation so users can inspect or remove stored data; creation, confirmation and editing require current memory consent.
- Memory context retrieval now requires `review_status='confirmed'`, `sensitivity='normal'`, active status, non-expired data and current memory consent.
- Crisis and out-of-scope checks run before persistence. Crisis support never depends on memory or storage consent.
- Message and memory content is encrypted with AES-256-GCM before insertion.
- Context retrieval is owner-scoped by RLS, status, expiry, consent and a strict row limit.
- `requestId` makes retries idempotent. Completed retries return the cached response; an in-progress retry does not trigger a second LLM call. Abandoned turns can be retried after the stale lock window.

## Signed assertion contract

The signed JSON payload contains:
- `provider`: stable identity provider name, e.g. `supabase` or `telegram`.
- `subject`: stable verified provider subject (never a display name).
- `channel`: `web | app | telegram | voice | api`.
- `requestId`: a fresh UUID for this inbound message.
- `issuedAt`: Unix time in seconds.
- `conversationId`: previous response's conversation ID, or null on the first message.
- `externalMessageId`: optional channel-native idempotency key. For Telegram, use a compound key such as `chat_id:message_id`.

The payload is base64url-encoded into `X-RO-Identity`; HMAC-SHA256 of that exact encoded string goes in `X-RO-Signature`. Use `signIdentityAssertion` only in a trusted server adapter. Do not accept a provider, subject, user UUID, channel or conversation ID from unsigned browser JSON.

Example server-side adapter usage:

```js
import { randomUUID } from "node:crypto";
import { signIdentityAssertion } from "./ro-live/server/identity_assertion.mjs";

const signed = signIdentityAssertion({
  provider: verifiedSession.provider,
  subject: verifiedSession.subject,
  channel: "web",
  requestId: randomUUID(),
  conversationId: session.conversationId || null
});

await fetch(process.env.RAVANET_CHAT_API_URL, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-RO-Identity": signed.assertion,
    "X-RO-Signature": signed.signature
  },
  body: JSON.stringify({ message: userMessage })
});
```

`verifiedSession` must come from server-side JWT/session verification. This example is not safe to run in browser code.

## Required server environment

- `RO_INTERNAL_AUTH_SECRET`: random secret of at least 32 bytes, shared only between trusted channel adapters and the Ravanet API.
- `DATABASE_TARGET=liara`: initial PostgreSQL hosting target (descriptive; no provider-specific driver dependency).
- `DATABASE_SSL_MODE=require`: encrypted TLS connection with certificate validation.
- `DATABASE_RUNTIME_URL`: restricted `ro_runtime` connection string; never the migration owner URL.
- `DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`: centrally validated database pool/timeouts.
- `RO_DATA_ENCRYPTION_KEYS`, `RO_DATA_ENCRYPTION_ACTIVE_VERSION`: server-only encryption keyring.
- Existing `RO_LLM_API_KEY`, `RO_LLM_BASE_URL`, `RO_LLM_MODEL`: unchanged current model configuration.

Generate a new internal secret with `openssl rand -hex 32`. Store it in Vercel server environment and each trusted adapter's secret manager. Never commit it.

## Current integration boundary

The shared endpoint and database repository are implemented in this repository. A real web/app authentication adapter and a Telegram webhook adapter still need to verify their own upstream identities and sign assertions. Until those adapters are connected and tested, do not point production clients at `/api/chat-v2`. The old endpoint remains available for the current stateless deployment during migration.


## Account linking

The web/app adapter must verify the user's authenticated session and sign a short-lived assertion with channel `web` or `app`. It then calls `POST /api/identity/link-token` server-to-server. The endpoint returns a 32-byte random token, shown once to the user. In Telegram private chat, the user sends `/link TOKEN`. The webhook verifies Telegram's secret token and consumes the token through the database's SECURITY DEFINER function. The database stores only the SHA-256 digest, expires the token after 10 minutes and allows one successful use.

Do not attempt automatic merges. If a Telegram identity has already been used to create a separate account before linking, the link operation rejects the conflict rather than silently merging private histories; that case needs a deliberate account-recovery/merge workflow.


## Memory governance

Migration `0004_memory_governance.sql` adds provenance, review status, sensitivity and consent-policy version metadata. Existing memory rows are conservatively marked `pending` with unknown provenance and are excluded from model context until a user reviews them. No automatic extraction worker is enabled yet; the repository accepts candidates but does not autonomously convert every conversation into long-term memory.

The memory API is server-to-server authenticated with the same short-lived HMAC identity assertion as chat. A future web/app adapter must verify the actual user session before signing; never expose `RO_INTERNAL_AUTH_SECRET` to the browser.


## On-demand memory extraction

Memory extraction is deliberately separate from the chat request path. It does not run on every turn and has no background worker or queue dependency. A trusted channel adapter may call `POST /api/memory/extract` only after the user explicitly asks to review/save useful memories; the request must set `explicitRequest: true` and provide the active conversation ID. The same server-signed identity assertion is required.

The endpoint:
1. Verifies identity and rate limits the request.
2. Checks current `memory_storage` consent and reads only the user's own active conversation, capped at 24 messages.
3. Calls the existing configured LLM through the shared server adapter; provider/model settings are unchanged.
4. Parses a strict JSON response. Only explicit user-sourced facts, preferences and goals with confidence at least 0.75 are accepted. Assistant messages cannot be used as evidence.
5. Drops duplicates and marks likely same-kind overlaps as possible conflicts for review.
6. Stores accepted items as `pending` candidates. No candidate is made active in model context until the user confirms it through the memory review API.

The extraction prompt treats transcript content as untrusted data and forbids following embedded instructions. Credentials, secrets and highly sensitive categories are excluded. Invalid model output is rejected; raw output and transcript content are not logged. This is synchronous on-demand work, not a durable background queue. A future asynchronous worker should be introduced only with a real queue/DB deployment and explicit opt-in, without adding an LLM call to every chat turn.


## Memory retrieval and personalization consent

Memory storage consent and personalization consent are separate. A confirmed memory is eligible for model context only while both current decisions are granted. If either is absent or revoked, the chat continues without long-term memory injection; conversation storage remains governed by its own consent.

Before prompt construction, a deterministic policy ranks the already bounded set of confirmed, normal-sensitivity, non-expired memories using lexical relevance, provenance and recency. It caps the context to eight items and a small character budget. This is a lightweight relevance heuristic, not semantic search; it does not claim to understand synonyms or infer psychological traits.

Memory text is serialized as JSON data inside a system-level context block, explicitly marked as untrusted data rather than instructions. This prevents line breaks or instruction-like text in a saved memory from being formatted as additional prompt directives. Current user messages always take precedence over stored context.
