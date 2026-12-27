import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retrieve, ragStats } from "./retrieve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataset = JSON.parse(fs.readFileSync(path.join(here, "retrieval_eval.json"), "utf8"));
const results = dataset.cases.map((item) => {
  const hits = retrieve(item.query, 5);
  const index = hits.findIndex((hit) => hit.id === item.expected);
  return { query: item.query, expected: item.expected, rank: index < 0 ? null : index + 1, hits: hits.map((hit) => hit.id) };
});
const hitRate = results.filter((row) => row.rank !== null).length / results.length;
const mrr = results.reduce((sum, row) => sum + (row.rank ? 1 / row.rank : 0), 0) / results.length;
console.log(JSON.stringify({ corpus: ragStats(), cases: results.length, hitRateAt5: hitRate, mrrAt5: mrr, misses: results.filter((row) => row.rank === null) }, null, 2));
assert.ok(hitRate >= 0.8, "RAG retrieval hit@5 below 80%");
