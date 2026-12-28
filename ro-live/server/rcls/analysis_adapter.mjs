import { inspectPrivacy,minimizeText } from "./privacy.mjs";

const SIGNAL_LABELS = {
  user_correction:new Set(["response_misalignment"]),
  explicit_feedback:new Set(["reported_helpful","reported_unhelpful"]),
  retrieval_gap:new Set(["possible_knowledge_gap","possible_gap"]),
  intent_signal:new Set(["explicit_guidance_request"]),
  behavior_pattern:new Set(["possible_recurring_pattern"]),
};
function safeString(value,max) {
  return String(value || "").replace(/\s+/g," ").trim().slice(0,max);
}
function normalizeAnalysis(payload) {
  const signals = Array.isArray(payload?.signals) ? payload.signals : [];
  const claims = Array.isArray(payload?.knowledge_claims) ? payload.knowledge_claims : [];
  return {
    signals:signals.filter((x) => SIGNAL_LABELS[x?.type]?.has(safeString(x.label,120)))
      .slice(0,8).map((x) => ({
        type:x.type,label:safeString(x.label,120),
        weight:Math.max(0,Math.min(1,Number(x.confidence) || 0.5)),
        evidence_hash:safeString(x.evidence_hash,64),
        provenance:{ extractor:"rcls_model_analysis",evidence:"minimized_event_and_rag" },
        clinical_claim:false,
      })),
    claims:claims.filter((x) => safeString(x?.claim,600).length >= 12)
      .slice(0,5).map((x) => {
        const claim = minimizeText(safeString(x.claim,600),600);
        if (!inspectPrivacy(claim).allowed || claim.length < 12) return null;
        const conflictRationale = minimizeText(safeString(x.conflict_rationale,600),600);
        return {
          claim,confidence:Math.max(0,Math.min(1,Number(x.confidence)||0.3)),
          source_refs:Array.isArray(x.source_refs) ? x.source_refs.map((v)=>safeString(v,300)).filter(Boolean).slice(0,8) : [],
          related_chunk_ids:Array.isArray(x.related_chunk_ids) ? x.related_chunk_ids.map((v)=>safeString(v,100)).filter(Boolean).slice(0,8) : [],
          possible_conflict:x.possible_conflict === true,
          conflict_rationale:inspectPrivacy(conflictRationale).allowed ? conflictRationale : "",
        };
      }).filter(Boolean),
  };
}

export function createOpenAICompatibleRclsAnalyzer({ baseUrl,model,apiKey,timeoutMs = 8000 }) {
  if (!baseUrl || !model || !apiKey) throw new TypeError("independent_rcls_analysis_provider_config_required");
  const base = String(baseUrl).replace(/\/+$/,"");
  return async function analyze(minimizedEvent,ragChunks = []) {
    const evidence = ragChunks.slice(0,5).map((c) => ({
      id:c.id,title:String(c.title || "").slice(0,160),
      text:String(c.text || "").slice(0,700),
      source_ids:(c.source_ids || []).slice(0,6),
    }));
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),timeoutMs);
    try {
      const response = await fetch(base.endsWith("/chat/completions") ? base : base + "/chat/completions",{
        method:"POST",
        headers:{ "Content-Type":"application/json",Authorization:"Bearer "+apiKey },
        signal:controller.signal,
        body:JSON.stringify({
          model,temperature:0.1,max_tokens:1100,response_format:{type:"json_object"},
          messages:[
            { role:"system",content:"You are a privacy-preserving product quality analyst for a mental-wellness assistant. Analyze only the minimized user text and supplied RAG excerpts. Return JSON with keys signals and knowledge_claims. Allowed signal labels only: user_correction/response_misalignment; explicit_feedback/reported_helpful or reported_unhelpful; retrieval_gap/possible_knowledge_gap; intent_signal/explicit_guidance_request; behavior_pattern/possible_recurring_pattern. Never invent labels or copy user wording. Do not diagnose, estimate risk, infer identity, or treat user/model statements as clinical truth. A knowledge_claim must be a cautious, reviewable candidate with source_refs and related_chunk_ids. Compare each claim semantically with the supplied RAG excerpts: set possible_conflict=true only for a plausible direct incompatibility, and provide a short conflict_rationale plus the relevant source_refs and related_chunk_ids. Set it false for related, consistent, or insufficient evidence. This is a review flag, never a clinical conclusion. Do not quote the user or repeat personal details. If evidence is insufficient return empty arrays." },
            { role:"user",content:JSON.stringify({ minimized_text:String(minimizedEvent?.text || "").slice(0,1800),rag_evidence:evidence }) },
          ],
        }),
      });
      if (!response.ok) throw new Error("rcls_analysis_http_"+response.status);
      const data = await response.json();
      const raw = data.choices?.[0]?.message?.content || "";
      let parsed;
      try { parsed = JSON.parse(raw); } catch { throw new Error("rcls_analysis_invalid_json"); }
      return normalizeAnalysis(parsed);
    } finally { clearTimeout(timeout); }
  };
}
