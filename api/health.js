import { ragStats } from "../ro-live/server/rag/retrieve.mjs";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }
  let ragAvailable = false;
  let rag = null;
  try {
    rag = ragStats();
    ragAvailable = Number(rag?.chunks || 0) > 0;
  } catch {
    rag = null;
  }
  const configured = Boolean(
    (process.env.RO_LLM_API_KEY || process.env.RO_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY) &&
    (process.env.RO_LLM_BASE_URL || process.env.RO_BASE_URL || process.env.DEEPSEEK_BASE_URL || process.env.OPENAI_BASE_URL) &&
    (process.env.RO_LLM_MODEL || process.env.RO_MODEL || process.env.DEEPSEEK_MODEL || process.env.OPENAI_MODEL)
  );
  return res.status(200).json({
    ok: true,
    service: "ravanet-ro-vercel",
    checks: { rag: ragAvailable, modelConfigured: configured },
    rag: rag ? { chunks: rag.chunks, version: rag.version } : null
  });
}
