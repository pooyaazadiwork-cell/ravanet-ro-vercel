import { ragStats } from "../ro-live/server/rag/retrieve.mjs";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  let rag = null;
  try {
    rag = ragStats();
  } catch (e) {
    rag = { error: String(e.message || e) };
  }
  return res.status(200).json({
    ok: true,
    service: "ravanet-ro-vercel",
    unified: true,
    stack: "ro-live",
    rag,
    env: {
      hasKey: Boolean(
        process.env.RO_LLM_API_KEY ||
          process.env.RO_API_KEY ||
          process.env.DEEPSEEK_API_KEY ||
          process.env.OPENAI_API_KEY
      ),
      hasBase: Boolean(
        process.env.RO_LLM_BASE_URL ||
          process.env.RO_BASE_URL ||
          process.env.DEEPSEEK_BASE_URL ||
          process.env.OPENAI_BASE_URL
      ),
      model:
        process.env.RO_LLM_MODEL ||
        process.env.RO_MODEL ||
        process.env.DEEPSEEK_MODEL ||
        process.env.OPENAI_MODEL ||
        null,
    },
  });
}
