import { sha256 } from "./privacy.mjs";
import { keyedDigest } from "./identity.mjs";

const CORRECTION = /(اشتباه برداشت|منظورم این نبود|نه،? این طور نیست|you misunderstood|that's not what i meant)/i;
const POSITIVE = /(این کمک کرد|مفید بود|بهتر شدم|کار کرد|that helped|useful|worked for me)/i;
const NEGATIVE = /(کمک نکرد|مفید نبود|بدتر شدم|جواب نداد|didn't help|not useful|made it worse)/i;
const RETRIEVAL_GAP = /(منبع|رفرنس|شواهد|دقیق نیست|اشتباهه|این موضوع رو نمی.?دونی|source|evidence|incorrect)/i;
const ADVICE_REQUEST = /(چیکار کنم|چه کار کنم|راهکار|پیشنهادت چیه|what should i do|give me advice)/i;

export function extractInteractionSignals(minimizedEvent,{hashSecret}={}) {
  const text = String(minimizedEvent?.text || "");
  if (!text) return [];
  const signals = [];
  if (CORRECTION.test(text)) signals.push({ type: "user_correction", label: "response_misalignment", weight: 1 });
  if (POSITIVE.test(text)) signals.push({ type: "explicit_feedback", label: "reported_helpful", weight: 1 });
  if (NEGATIVE.test(text)) signals.push({ type: "explicit_feedback", label: "reported_unhelpful", weight: 1 });
  if (RETRIEVAL_GAP.test(text)) signals.push({ type: "retrieval_gap", label: "possible_knowledge_gap", weight: 0.6 });
  if (ADVICE_REQUEST.test(text)) signals.push({ type: "intent_signal", label: "explicit_guidance_request", weight: 0.5 });
  return signals.map((signal) => ({
    ...signal,
    evidence_hash: hashSecret
      ? keyedDigest({value:text,secret:hashSecret,purpose:"signal-evidence"})
      : sha256(text),
    provenance: { extractor: "rcls_rules_v1", evidence: "minimized_text_only" },
    clinical_claim: false,
  }));
}
