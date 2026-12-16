# Ro source of truth (Vercel deploy)

This repository **`ravanet-ro-vercel`** is what Vercel deploys.

It now includes:
- `api/chat.js` — production chat (safety_lib + RAG + system_prompt_v5 + memoryContext)
- `api/telegram.js` — same safety/system stack
- `ro-live/` — full developed Ro stack (server, RAG chunks, prompts, eval)

Mirror research repo: `ravanet-ro` should stay in sync for docs/R&D.
