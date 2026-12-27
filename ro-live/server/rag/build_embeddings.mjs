/**
 * Build the optional dense vector index for Ro's knowledge corpus.
 * Usage: configure RO_EMBEDDINGS_BASE_URL, RO_EMBEDDINGS_MODEL and RO_EMBEDDINGS_API_KEY,
 * then run: node ro-live/server/rag/build_embeddings.mjs
 * These are separate embeddings credentials; chat-model credentials are untouched.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getKnowledgeChunks, getEmbeddingText, getCorpusFingerprint } from "./retrieve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = String(process.env.RO_EMBEDDINGS_BASE_URL || "").replace(/\/+$/, "");
const model = String(process.env.RO_EMBEDDINGS_MODEL || "");
const key = process.env.RO_EMBEDDINGS_API_KEY || "";
const batchSize = Math.max(1, Math.min(64, Number(process.env.RO_EMBEDDINGS_BATCH_SIZE || 24)));
if (!base || !model) throw new Error("Set RO_EMBEDDINGS_BASE_URL and RO_EMBEDDINGS_MODEL.");
const endpoint = base.endsWith("/embeddings") ? base : base + "/embeddings";
const chunks = getKnowledgeChunks();
const vectors = [];
let dimensions = 0;

async function requestBatch(batch, attempt = 1) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (key) headers.Authorization = "Bearer " + key;
    const response = await fetch(endpoint, {
      method: "POST", headers, signal: controller.signal,
      body: JSON.stringify({ model, input: batch.map(getEmbeddingText) }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error("HTTP " + response.status + ": " + (payload.error?.message || response.statusText));
    const data = Array.isArray(payload.data) ? payload.data : [];
    if (data.length !== batch.length) throw new Error("Expected " + batch.length + " vectors, received " + data.length);
    const ordered = [...data].sort((a, b) => Number(a.index || 0) - Number(b.index || 0));
    const validated = [];
    let batchDimensions = dimensions;
    for (let i = 0; i < ordered.length; i++) {
      const vector = ordered[i].embedding;
      if (!Array.isArray(vector) || !vector.length || vector.some((x) => !Number.isFinite(Number(x)))) {
        throw new Error("Invalid embedding for chunk " + batch[i].id);
      }
      if (!batchDimensions) batchDimensions = vector.length;
      if (vector.length !== batchDimensions) throw new Error("Embedding dimensions changed within one batch");
      validated.push({ id: batch[i].id, vector: vector.map(Number) });
    }
    dimensions = batchDimensions;
    vectors.push(...validated);
  } catch (error) {
    if (attempt >= 3) throw error;
    await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    return requestBatch(batch, attempt + 1);
  } finally {
    clearTimeout(timeout);
  }
}

for (let i = 0; i < chunks.length; i += batchSize) {
  const batch = chunks.slice(i, i + batchSize);
  await requestBatch(batch);
  process.stdout.write("Embedded " + Math.min(i + batch.length, chunks.length) + "/" + chunks.length + "\n");
}
const output = {
  schema_version: 1,
  model,
  dimensions,
  fingerprint: getCorpusFingerprint(),
  generated_at: new Date().toISOString(),
  vectors,
};
const destination = path.join(here, "embeddings.json");
const temporary = destination + ".tmp";
await fs.writeFile(temporary, JSON.stringify(output));
await fs.rename(temporary, destination);
console.log("Wrote " + vectors.length + " vectors (" + dimensions + " dimensions) to " + destination);
