/**
 * Ro RAG v2.0
 * Persian-aware BM25 + optional dense embeddings + Reciprocal Rank Fusion.
 * Dense retrieval is enabled only when a matching, precomputed index and an
 * independently configured embeddings endpoint are available. LLM credentials
 * and model routing are deliberately not read or modified here.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { loadApprovedOverlayChunks } from "./overlay_loader.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILES = ["policy", "safety", "clinical", "core", "skills", "product", "iran", "evidence", "advanced"];
const STOP = new Set(("و در به از که این را با برای یک می شود است نه تا روی اما یا اگر هم دیگه ای ها های تو من ما شما آن منو که را اینها آنها هست بود شده شود میکند کردم کردی کنند کنیم کنید خیلی بیشتر کمتر یکم یه").split(" "));
const SYNONYMS = new Map([
  ["دلشوره", ["اضطراب", "نگرانی", "ترس"]],
  ["استرس", ["فشار روانی", "تنش", "اضطراب"]],
  ["فکر", ["برداشت", "تفسیر", "افکار خودکار"]],
  ["ذهنخوانی", ["ذهن خوانی", "برداشت", "تفسیر"]],
  ["بدبینی", ["پیش بینی منفی", "فاجعه سازی"]],
  ["بیحوصلگی", ["خلق پایین", "بی انرژی", "بی انگیزگی"]],
  ["بیانرژی", ["خستگی", "خلق پایین", "فعال سازی رفتاری"]],
  ["افسرده", ["خلق پایین", "افسردگی"]],
  ["پانیک", ["حمله اضطرابی", "وحشت", "تپش قلب"]],
  ["وسواس", ["ocd", "اطمینان خواهی", "چک کردن"]],
  ["خودکشی", ["خودآسیبی", "خطر فوری", "طرح ایمنی"]],
  ["خودآزاری", ["خودآسیبی", "طرح ایمنی", "بحران"]],
  ["دعوا", ["تعارض", "خشم", "کاهش تنش"]],
  ["رابطه", ["تعارض", "مرزبندی", "ارتباط"]],
  ["نه", ["مرزبندی", "قاطعیت"]],
  ["کار", ["فرسودگی شغلی", "فشار شغلی", "محیط کار"]],
  ["خواب", ["بی خوابی", "بی خوابی", "روتین خواب"]],
  ["غم", ["سوگ", "اندوه", "خلق پایین"]],
  ["تنهایی", ["انزوای اجتماعی", "ارتباط اجتماعی"]],
  ["تروما", ["آسیب روانی", "فلش بک", "امنیت"]],
  ["تمرین", ["مهارت", "اقدام کوچک", "تمرین عملی"]],
]);

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[يى]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/[ۀة]/g, "ه")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[‌‍]/g, " ")
    .replace(/[ـ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function stemToken(token) {
  for (const suffix of ["ترین", "های", "ها", "ان", "ات", "تر"]) {
    if (token.length > suffix.length + 2 && token.endsWith(suffix)) return token.slice(0, -suffix.length);
  }
  return token;
}
function tokens(value) {
  return normalize(value).split(" ").filter((t) => t.length > 1 && !STOP.has(t)).map(stemToken);
}
function unique(values) { return [...new Set(values)]; }

function loadChunks() {
  const single = path.join(__dirname, "chunks.json");
  const all = fs.existsSync(single) ? JSON.parse(fs.readFileSync(single, "utf8")) : [];
  if (!fs.existsSync(single)) {
    for (const name of FILES) {
      const file = path.join(__dirname, `chunks_${name}.json`);
      if (fs.existsSync(file)) all.push(...JSON.parse(fs.readFileSync(file, "utf8")));
    }
  }
  // Method library is a separate, versioned source artifact. Convert entries to
  // retrieval chunks without mutating the authored library or prior RAG files.
  const methodsFile = path.join(__dirname, "therapy_methods_v1.json");
  if (fs.existsSync(methodsFile)) {
    const library = JSON.parse(fs.readFileSync(methodsFile, "utf8"));
    for (const method of library.methods || []) {
      all.push({
        id: `method_${method.id}`,
        domain: "therapy_methods",
        title: method.name,
        tags: [method.id, "روش درمانی", "مکتب درمانی"],
        kind: method.id === "trauma_informed" || method.id === "exposure_erp_boundary" ? "safety" : "clinical",
        text: [
          "هدف: " + method.purpose,
          "دامنه شواهد: " + method.evidence_scope,
          "موارد کاربرد: " + (method.indications || []).join("؛ "),
          "احتیاط‌ها و موارد منع: " + (method.cautions || []).join("؛ "),
          "گردش‌کار آموزشی: " + (method.workflow || []).join("؛ "),
          "خطاهای رایج درمانگر: " + (method.therapist_errors || []).join("؛ "),
          "سازگارسازی و مرز Ro: " + method.ro_adaptation,
        ].join("\\n"),
        search: [method.name, method.id, ...(method.indications || [])].join(" "),
        source_ids: method.sources || [],
        evidence_level: method.evidence_scope,
        intended_use: "روش‌شناسی آموزشی و راهنمای انتخاب مسیر گفتگو",
        not_for: "تشخیص یا اجرای مستقل درمان تخصصی؛ محدودیت‌های هر روش باید رعایت شود.",
      });
    }
  }
  all.push(...loadApprovedOverlayChunks());
  const seen = new Set();
  return all.filter((chunk) => {
    if (!chunk?.id || !chunk?.title || !chunk?.text || seen.has(chunk.id)) return false;
    seen.add(chunk.id);
    return true;
  });
}
function loadSources() {
  const file = path.join(__dirname, "sources.json");
  if (!fs.existsSync(file)) return [];
  try {
    const base = JSON.parse(fs.readFileSync(file, "utf8"));
    const extras = ["sources_advanced.json", "sources_methods.json"].flatMap((name) => {
      const p = path.join(__dirname, name);
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : [];
    });
    return [...base, ...extras];
  } catch { return []; }
}
const RAW = loadChunks();
const SOURCES = new Map(loadSources().map((s) => [s.id, s]));
const DOCS = RAW.map((c) => {
  const title = normalize(c.title);
  const tags = normalize((c.tags || []).join(" "));
  const search = normalize(c.search || "");
  const body = normalize(c.text);
  const all = normalize(`${c.title} ${(c.tags || []).join(" ")} ${c.search || ""} ${c.text}`);
  return {
    ...c, titleNorm: title, tagsNorm: tags, searchNorm: search, bodyNorm: body,
    titleTokens: tokens(title), tagTokens: tokens(tags), terms: tokens(all),
    termFreq: new Map(), length: 0,
  };
});
const DF = new Map();
let TOTAL_LENGTH = 0;
for (const doc of DOCS) {
  for (const term of doc.terms) doc.termFreq.set(term, (doc.termFreq.get(term) || 0) + 1);
  doc.length = doc.terms.length;
  TOTAL_LENGTH += doc.length;
  for (const term of doc.termFreq.keys()) DF.set(term, (DF.get(term) || 0) + 1);
}
const AVG_LENGTH = DOCS.length ? TOTAL_LENGTH / DOCS.length : 1;

function detectIntent(query) {
  const q = normalize(query);
  return {
    crisis: /(خودکشی|خودآسیبی|خودآزاری|آسیب به خود|نمیخواهم زنده|نمیخوام زنده|به زندگی پایان|آسیب به دیگران|میخوام بکشم|میخواهم بکشم)/.test(q),
    medsDx: /(دارو|دوز|تشخیص|قرص|روان پزشک|نسخه|داروها)/.test(q),
    skillAsk: /(چیکار|چه کار|راهکار|چگونه|چطور|تمرین|کمک کن|آروم شم|آرام شم|راه حل|راهکار عملی|بهم بگو چطور)/.test(q),
    therapy: /(تراپیست|درمانگر|جلسه|تراپی|مشاور|روانشناس)/.test(q),
    safetySoft: /(خطر|هذیان|صداهایی|تهدید|خشونت|قصد آسیب|وسواس|ocd|تروما|فلش بک|پانیک|علائم جسمی)/.test(q),
    iranLife: /(خانواده|ازدواج|آبرو|مهاجرت|اجاره|گرون|رئیس|مملکت|سربازی|تحریم)/.test(q),
  };
}
function expandedQueryTerms(query) {
  const base = tokens(query);
  const expanded = [...base];
  for (const term of base) {
    for (const [key, values] of SYNONYMS) {
      if (term === key || (key.length > 3 && term.startsWith(key))) expanded.push(...tokens(values.join(" ")));
    }
  }
  return unique(expanded);
}
function allowedByIntent(doc, intent) {
  if (doc.kind === "safety" && !(intent.crisis || intent.medsDx || intent.safetySoft)) return false;
  if (intent.crisis && ["clinical", "product", "skills"].includes(doc.kind)) return false;
  if (intent.medsDx && doc.kind === "clinical") return false;
  return true;
}
function bm25(term, doc, { k1 = 1.5, b = 0.75 } = {}) {
  const tf = doc.termFreq.get(term) || 0;
  if (!tf) return 0;
  const n = DOCS.length;
  const df = DF.get(term) || 0;
  const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
  const denominator = tf + k1 * (1 - b + b * (doc.length / AVG_LENGTH));
  return idf * ((tf * (k1 + 1)) / denominator);
}
function lexicalRank(query, limit = 30) {
  const q = normalize(query);
  const queryTerms = expandedQueryTerms(query);
  if (!queryTerms.length) return [];
  const intent = detectIntent(query);
  const ranked = [];
  for (const doc of DOCS) {
    if (!allowedByIntent(doc, intent)) continue;
    let score = 0;
    let matched = 0;
    for (const term of queryTerms) {
      const weight = tokens(query).includes(term) ? 1 : 0.48;
      const value = bm25(term, doc);
      if (value > 0) { score += value * weight; matched += 1; }
      if (doc.titleTokens.includes(term)) score += 2.8 * weight;
      if (doc.tagTokens.includes(term)) score += 2.2 * weight;
    }
    if (q.length >= 5 && doc.titleNorm.includes(q)) score += 8;
    if (q.length >= 8 && doc.searchNorm.includes(q)) score += 3;
    if (intent.crisis && doc.kind === "safety") score += 5;
    if (intent.medsDx && doc.kind === "safety") score += 3;
    if (intent.skillAsk && doc.kind === "skills") score += 1.5;
    if (intent.therapy && doc.kind === "product") score += 1.5;
    if (intent.iranLife && /^(iran_|family|migration|money|work_humiliation|ocd_check)/.test(doc.id)) score += 2;
    if (matched) score += Math.min(2, matched / queryTerms.length * 2);
    if (score > 0) ranked.push({ chunk: doc, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
  return ranked.slice(0, limit);
}
function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return -1;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]), y = Number(b[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    dot += x * y; aa += x * x; bb += y * y;
  }
  return aa && bb ? dot / (Math.sqrt(aa) * Math.sqrt(bb)) : -1;
}
function loadEmbeddingIndex() {
  const file = path.join(__dirname, "embeddings.json");
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || parsed.schema_version !== 1 || !parsed.model || !Number.isInteger(parsed.dimensions) || parsed.dimensions < 1 || !Array.isArray(parsed.vectors)) return null;
    const map = new Map();
    for (const item of parsed.vectors) {
      if (!item?.id || !Array.isArray(item.vector) || item.vector.length !== parsed.dimensions) continue;
      if (item.vector.some((value) => !Number.isFinite(Number(value)))) continue;
      map.set(item.id, item.vector.map(Number));
    }
    return { model: parsed.model, dimensions: parsed.dimensions, fingerprint: parsed.fingerprint, vectors: map };
  } catch { return null; }
}
const EMBEDDINGS = loadEmbeddingIndex();
const queryEmbeddingCache = new Map();
function embeddingsConfig() {
  const base = String(process.env.RO_EMBEDDINGS_BASE_URL || "").replace(/\/+$/, "");
  const model = String(process.env.RO_EMBEDDINGS_MODEL || "");
  return { base, model, key: process.env.RO_EMBEDDINGS_API_KEY || "" };
}
function denseReady() {
  const config = embeddingsConfig();
  return Boolean(EMBEDDINGS && config.base && config.model && EMBEDDINGS.model === config.model && EMBEDDINGS.fingerprint === getCorpusFingerprint() && EMBEDDINGS.vectors.size >= Math.ceil(RAW.length * 0.95));
}
async function embedQuery(query) {
  const config = embeddingsConfig();
  if (!denseReady()) return null;
  const cacheKey = `${config.model}:${normalize(query)}`;
  if (queryEmbeddingCache.has(cacheKey)) return queryEmbeddingCache.get(cacheKey);
  const endpoint = config.base.endsWith("/embeddings") ? config.base : `${config.base}/embeddings`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2800);
  try {
    const headers = { "Content-Type": "application/json" };
    if (config.key) headers.Authorization = `Bearer ${config.key}`;
    const response = await fetch(endpoint, {
      method: "POST", headers, signal: controller.signal,
      body: JSON.stringify({ model: config.model, input: query }),
    });
    if (!response.ok) throw new Error(`embeddings_http_${response.status}`);
    const payload = await response.json();
    const vector = payload.data?.[0]?.embedding || payload.embeddings?.[0] || payload.embedding;
    if (!Array.isArray(vector) || vector.length !== EMBEDDINGS.dimensions) throw new Error("invalid_embedding_dimensions");
    queryEmbeddingCache.set(cacheKey, vector);
    if (queryEmbeddingCache.size > 128) queryEmbeddingCache.delete(queryEmbeddingCache.keys().next().value);
    return vector;
  } catch (error) {
    return null; // lexical retrieval remains available when the embedding service is down
  } finally {
    clearTimeout(timeout);
  }
}
function denseRank(queryVector, limit = 30) {
  if (!EMBEDDINGS || !Array.isArray(queryVector)) return [];
  const intent = detectIntent(queryVector.__query || "");
  const ranked = [];
  for (const doc of DOCS) {
    if (!allowedByIntent(doc, intent)) continue;
    const vector = EMBEDDINGS.vectors.get(doc.id);
    if (!vector) continue;
    const score = cosineSimilarity(queryVector, vector);
    if (score >= 0) ranked.push({ chunk: doc, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
  return ranked.slice(0, limit);
}
export function reciprocalRankFusion(lists, k = 60) {
  const scores = new Map();
  for (const list of lists) {
    list.forEach((row, index) => {
      const chunk = row.chunk || row;
      const id = chunk.id;
      if (!id) return;
      scores.set(id, (scores.get(id) || 0) + 1 / (k + index + 1));
    });
  }
  return [...scores.entries()].map(([id, score]) => ({ chunk: DOCS.find((d) => d.id === id), score }))
    .filter((row) => row.chunk).sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
}
function rerank(query, rows) {
  const qTokens = unique(tokens(query));
  const q = normalize(query);
  return rows.map((row) => {
    const doc = row.chunk;
    let bonus = 0;
    const title = new Set(doc.titleTokens);
    const tags = new Set(doc.tagTokens);
    for (const term of qTokens) {
      if (title.has(term)) bonus += 0.045;
      if (tags.has(term)) bonus += 0.035;
    }
    if (q.length > 5 && doc.titleNorm.includes(q)) bonus += 0.15;
    return { ...row, finalScore: row.score + bonus };
  }).sort((a, b) => b.finalScore - a.finalScore || a.chunk.id.localeCompare(b.chunk.id));
}
function diversify(rows, k) {
  const out = [], counts = new Map();
  for (const row of rows) {
    const kind = row.chunk.kind;
    const maxPerKind = kind === "safety" ? 3 : 2;
    const count = counts.get(kind) || 0;
    if (count >= maxPerKind) continue;
    counts.set(kind, count + 1);
    out.push(row.chunk);
    if (out.length >= k) break;
  }
  return out;
}
export function retrieve(query, k = 5, opts = {}) {
  const ranked = lexicalRank(query, opts.candidateK || 40);
  const reranked = rerank(query, ranked);
  return diversify(reranked, k);
}
export async function retrieveHybrid(query, k = 5, opts = {}) {
  const lexical = lexicalRank(query, opts.candidateK || 40);
  let dense = [];
  const vector = opts.queryVector || await embedQuery(query);
  if (vector && EMBEDDINGS) {
    const intent = detectIntent(query);
    dense = [];
    for (const doc of DOCS) {
      if (!allowedByIntent(doc, intent)) continue;
      const stored = EMBEDDINGS.vectors.get(doc.id);
      if (!stored) continue;
      const score = cosineSimilarity(vector, stored);
      if (score >= 0) dense.push({ chunk: doc, score });
    }
    dense.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
    dense = dense.slice(0, opts.candidateK || 40);
  }
  const fused = dense.length ? reciprocalRankFusion([lexical, dense], opts.rrfK || 60) : lexical;
  return diversify(rerank(query, fused), k);
}
export function getKnowledgeSources() {
  return [...SOURCES.values()].map((source) => ({ ...source }));
}
export function getKnowledgeChunks() {
  return RAW.map((c) => ({ ...c }));
}
export function getEmbeddingText(chunk) {
  return [chunk.title, (chunk.tags || []).join("، "), chunk.search || "", chunk.text, chunk.evidence_level || "", chunk.not_for || ""].filter(Boolean).join("\n");
}
export function getCorpusFingerprint() {
  return createHash("sha256").update(JSON.stringify(RAW)).digest("hex");
}
export function formatContext(chunks, maxChars = 3200) {
  if (!chunks?.length) return "";
  const header = "دانش بازیابی‌شده روانت (منبع آموزشی؛ نه تشخیص یا پروتکل درمان):\n\n";
  const parts = [];
  let used = header.length;
  for (const chunk of chunks) {
    const sources = (chunk.source_ids || []).map((id) => SOURCES.get(id)).filter(Boolean);
    const sourceLine = sources.length
      ? `منابع: ${sources.map((s) => `${s.organization} — ${s.title}`).join("؛ ")}`
      : "منبع: محتوای آموزشی داخلی؛ نیازمند بازبینی";
    const block = `[${chunk.kind}] ${chunk.title}\n${chunk.text}\n${sourceLine}${chunk.evidence_level ? `\nسطح شواهد: ${chunk.evidence_level}` : ""}${chunk.not_for ? `\nمحدودیت: ${chunk.not_for}` : ""}`;
    if (used + block.length + 2 > maxChars && parts.length) break;
    if (block.length + header.length > maxChars) continue;
    parts.push(block);
    used += block.length + 2;
  }
  return header + parts.join("\n\n");
}
export function ragStats() {
  const missingSources = unique(RAW.flatMap((c) => c.source_ids || []).filter((id) => !SOURCES.has(id)));
  return {
    version: "2.0-hybrid",
    chunks: RAW.length,
    sources: SOURCES.size,
    kinds: unique(RAW.map((c) => c.kind)),
    lexical: "BM25",
    fusion: denseReady() ? "BM25+Dense/RRF" : "BM25 (dense index/provider not configured)",
    denseReady: denseReady(),
    embeddingModel: EMBEDDINGS?.model || null,
    missingSourceIds: missingSources,
  };
}
export function retrieveDebug(query, k = 5) {
  const hits = retrieve(query, k);
  return { query, method: "BM25+field boosts+query expansion", hits: hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title })), contextChars: formatContext(hits).length };
}
