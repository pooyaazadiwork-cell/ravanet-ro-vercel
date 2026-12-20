# Ro AI Core 1.7 — API hardening

## What changed
- Client history is normalized to user/assistant turns and bounded by item and character limits.
- Client-supplied `memoryContext`, `memory`, model, temperature and token settings are not trusted or forwarded.
- Output token budget is server-controlled by `RO_MAX_TOKENS` and hard-capped at 1200.
- CORS allows same-origin requests and optional explicit origins in `RO_ALLOWED_ORIGINS` (comma-separated).
- Upstream model calls have a timeout; provider response bodies and secrets are not returned to clients.
- Correct HTTP error codes are returned for upstream/configuration failures.
- System prompt revised for natural Persian, continuity, user autonomy and professional boundaries.
- Node test suite and GitHub Actions checks added.

## Required configuration
Keep the existing model provider, API key, base URL and model environment variables unchanged. Optional:
- `RO_ALLOWED_ORIGINS`: comma-separated additional frontend origins.
- `RO_MAX_TOKENS`: server-side output budget (256–1200; default 900).

## Important limitations
- This repo does not currently implement an authenticated user/session system. Do not expose a long-lived shared secret in browser code. Per-user persistent memory must not be enabled until the main app provides a verified server-side identity and consent record.
- No distributed rate limiter is added here; in-memory limits are not reliable on serverless deployments. Add a shared limiter (e.g. Upstash) alongside authenticated identity before public scale.
- The automated suite tests deterministic request boundaries and safety/RAG modules, not clinical efficacy or live LLM quality.
- Deploy as a Vercel Preview first. Verify health, ordinary chat, continuity, safety boundaries and provider timeout before merging.
