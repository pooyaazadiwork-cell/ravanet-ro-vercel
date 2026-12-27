# Optional Dense Embeddings Setup

The current live retrieval engine works without this step using Persian-aware BM25. This setup adds semantic retrieval and RRF fusion when an OpenAI-compatible embeddings endpoint is available.

## Environment variables

Set these as **separate deployment variables** (for example, Vercel Project Settings → Environment Variables):

- `RO_EMBEDDINGS_BASE_URL`: provider API base URL, normally ending in `/v1`, or the full `/embeddings` endpoint.
- `RO_EMBEDDINGS_MODEL`: exact embedding model identifier.
- `RO_EMBEDDINGS_API_KEY`: optional provider key if the endpoint requires bearer authentication.
- `RO_EMBEDDINGS_BATCH_SIZE`: optional batch size, default 24, maximum 64.

These are not the chat variables. Do not replace or rename `RO_LLM_API_KEY`, `RO_LLM_BASE_URL`, or `RO_LLM_MODEL`. The chat model route is unchanged.

## Generate the vector file

Run from the repository root in an environment where the embedding provider is reachable:

```bash
RO_EMBEDDINGS_BASE_URL="https://YOUR-PROVIDER/v1" \
RO_EMBEDDINGS_MODEL="YOUR-EMBEDDING-MODEL" \
RO_EMBEDDINGS_API_KEY="YOUR-EMBEDDING-KEY" \
node ro-live/server/rag/build_embeddings.mjs
```

The script:
- sends chunks in bounded batches;
- retries transient failures;
- validates dimensions and finite numeric values;
- writes `ro-live/server/rag/embeddings.json` atomically;
- records the exact model, vector dimensions, generation time and corpus fingerprint.

Do not commit API keys or put them in the JSON index. The index contains only vectors and metadata.

## Deploy

After generating the index, add the generated `embeddings.json` to the same branch and deploy a Preview. Configure the three `RO_EMBEDDINGS_*` environment variables in that Preview's Vercel environment. Check `GET /api/health`: `rag.denseReady` must be true and `rag.fusion` must report `BM25+Dense/RRF`.

If the embedding model or corpus changes, regenerate the index. A mismatched fingerprint or model automatically disables dense retrieval and safely falls back to BM25.

## Provider compatibility

The adapter expects an OpenAI-compatible embeddings request:
`POST /embeddings` with `{ model, input }`, and a response containing `data[].embedding`. Confirm the exact endpoint, model identifier, input limits and authentication format in the provider's current documentation before configuring it. Do not assume that a chat-completions endpoint can generate embeddings.
