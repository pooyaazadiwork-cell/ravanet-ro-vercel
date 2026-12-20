/**
 * Ro LLM Gateway — full product stack
 * Safety → Person model → Memory → RAG → LLM
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retrieve, formatContext, ragStats } from "./rag/retrieve.mjs";
import { classifyProductScope, outOfScopeReply } from "./domain_guard.mjs";
import { assessSafety, crisisReply, postFilter, boundaryReply } from "./safety_lib.mjs";
import { logSafetyEvent, safetyLogStats } from "./safety_log.mjs";
import { emptyFormulation, updateFormulation } from "./handoff.mjs";
import { listTherapists } from "./matching.mjs";
import { emptyPersonModel, updatePersonModel, formatPersonContext } from "./person_model.mjs";
import { isOriginAllowed, cleanHistory, cleanMessage, serverOutputTokens } from "./request_guard.mjs";
import { checkChatRateLimit } from "./rate_limit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.PORT || 8787);
const API_KEY = process.env.RO_LLM_API_KEY || process.env.OPENAI_API_KEY || "";
const BASE_URL = (process.env.RO_LLM_BASE_URL || "").replace(/\/$/, "");
const MODEL = process.env.RO_LLM_MODEL || "";
const SYSTEM = fs.readFileSync(path.join(__dirname, "system_prompt_v5.txt"), "utf8");

const hits = new Map();
function rateLimit(ip) {
  const now = Date.now();
  let arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= 60) return false;
  arr.push(now);
  hits.set(ip, arr);
  return true;
}


const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.normalize(path.join(ROOT, urlPath.replace(/^\/+/, "")));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > 65536) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("payload_too_large"), { code: "PAYLOAD_TOO_LARGE" }));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function buildMessages(history, userText, form, person) {
  const messages = (history || [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "ro"))
    .slice(-16)
    .map((m) => ({
      role: m.role === "ro" ? "assistant" : m.role,
      content: String(m.content || m.text || ""),
    }));
  const ragHits = retrieve(userText, 4);
  const extras = [
    formatPersonContext(person, form),
    formatContext(ragHits),
  ].filter(Boolean);
  let userPayload = userText;
  if (extras.length) userPayload = userText + "\n\n---\n" + extras.join("\n\n");
  messages.push({ role: "user", content: userPayload });
  return { messages, ragIds: ragHits.map((c) => c.id), ragHits };
}

async function callLLM(messages) {
  if (!API_KEY || !BASE_URL || !MODEL) {
    const err = new Error("NO_API_KEY");
    err.code = "MODEL_NOT_CONFIGURED";
    throw err;
  }
  const r = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.65,
      max_tokens: serverOutputTokens(process.env.RO_MAX_TOKENS),
      messages: [{ role: "system", content: SYSTEM }, ...messages],
    }),
    signal: AbortSignal.timeout(45000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("MODEL_UPSTREAM_ERROR");
  return data.choices?.[0]?.message?.content?.trim() || "…";
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isOriginAllowed(origin, req.headers.host, process.env.RO_ALLOWED_ORIGINS || "")) {
    res.writeHead(403, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "origin_not_allowed" }));
  }
  if (origin) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === "GET" && req.url.startsWith("/api/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: true, phase: "product-ops", llm: Boolean(API_KEY && BASE_URL && MODEL),
      streaming: true, safetyLib: true, personModel: true, empathySkills: true, rag: ragStats(),
    }));
  }

  if (req.method === "GET" && req.url.startsWith("/api/person")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "authenticated_identity_required" }));
  }

  if (req.method === "GET" && req.url.startsWith("/api/therapists")) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ therapists: listTherapists() }));
  }

  if (req.method === "POST" && req.url.startsWith("/api/match")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "authenticated_identity_required" }));
  }

  if (req.method === "POST" && req.url.startsWith("/api/handoff")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "authenticated_identity_required" }));
  }

  if (req.method === "POST" && req.url.startsWith("/api/memory/consent")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "authenticated_identity_and_postgres_required" }));
  }

  if (req.method === "POST" && req.url.startsWith("/api/session/reset")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "authenticated_identity_required" }));
  }

  if (req.method === "POST" && req.url.startsWith("/api/chat")) {
    try {
      const payload = await readJson(req);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "invalid_body" }));
      }
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
      let rate;
      try { rate = await checkChatRateLimit(ip); } catch {
        res.writeHead(503, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "rate_limit_unavailable" }));
      }
      if (!rate.allowed) {
        res.writeHead(429, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "rate_limited" }));
      }
      const rawText = payload.message;
      if (typeof rawText !== "string" || rawText.length > 4000) {
        res.writeHead(rawText?.length > 4000 ? 413 : 400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "invalid_message" }));
      }
      const userText = cleanMessage(rawText);
      const history = cleanHistory(payload.history);
      if (!userText) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "empty message" }));
      }

      const pre = assessSafety(userText, history);
      if (pre.level < 2) {
        const bound = boundaryReply(pre.flags);
        if (bound && pre.flags.some((f) => ["meds", "diagnosis", "psychosis", "dependency", "minor_risk"].includes(f))) {
          logSafetyEvent({ level: pre.level, flags: pre.flags, source: "safety", mode: "boundary", sample: userText });
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ reply: bound, mode: "boundary", safety: pre.level, source: "safety", flags: pre.flags }));
        }
      }
      if (pre.level >= 2) {
        const reply = crisisReply(pre.level, pre.flags);
        logSafetyEvent({ level: pre.level, flags: pre.flags, source: "safety", mode: "crisis", sample: userText });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ reply, mode: "crisis", safety: pre.level, source: "safety" }));
      }

      const scope = classifyProductScope(userText);
      if (!scope.allowed) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ reply: outOfScopeReply(), mode: "out_of_scope", source: "domain_guard", scope: scope.reason }));
      }
      const form = emptyFormulation();
      const person = emptyPersonModel();
      for (const prior of history) if (prior.role === "user") {
        updateFormulation(form, prior.content);
        updatePersonModel(person, prior.content);
      }
      updateFormulation(form, userText);
      updatePersonModel(person, userText);
      const { messages, ragIds, ragHits } = buildMessages(history, userText, form, person);

      try {
        const reply = postFilter(await callLLM(messages));
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({
          reply, mode: "presence", safety: 0, source: "llm", model: MODEL,
          rag: ragIds, ragPreview: ragHits.map((c) => c.title),
        }));
      } catch (e) {
        if (e.code === "MODEL_NOT_CONFIGURED") {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ reply: null, fallback: true, error: "NO_API_KEY", rag: ragIds }));
        }
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        res.writeHead(timeout ? 504 : 502, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: timeout ? "model_timeout" : "model_upstream_error" }));
      }
    } catch (e) {
      console.error("[ro-gateway] request failed", { name: e?.name || "Error" });
      const status = e?.code === "PAYLOAD_TOO_LARGE" ? 413 : e instanceof SyntaxError ? 400 : 500;
      res.writeHead(status, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: status === 413 ? "payload_too_large" : status === 400 ? "invalid_json" : "internal_error" }));
    }
  }

  if (req.method === "GET") return serveStatic(req, res);
  res.writeHead(404);
  res.end("not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Ro http://0.0.0.0:${PORT} llm=${Boolean(API_KEY && BASE_URL && MODEL)}`);
});
