import { requireConsent } from "./consent.mjs";
import { minimizeConversation,minimizeText,inspectPrivacy } from "./privacy.mjs";
import { extractInteractionSignals } from "./insight_extractor.mjs";
import { compareCandidateToRag } from "./contradiction_detector.mjs";
import { hashUserReference,keyedDigest } from "./identity.mjs";

export function createRclsService({
  repository,getKnowledgeChunks,identitySecret = process.env.RCLS_IDENTITY_HMAC_KEY,
  analyze = null,retrieveKnowledge = async () => getKnowledgeChunks().slice(0,5),
  clock = () => new Date(),
}) {
  if (!repository) throw new TypeError("rcls_repository_required");
  const capture = async ({ tenantId,userRefHash,purpose = "quality_analysis",event }) => {
    if (purpose !== "quality_analysis") throw new Error("capture_pipeline_only_accepts_quality_analysis_consent");
    await requireConsent(repository,{ tenantId,userRefHash },purpose);
    const minimized = minimizeConversation(event,{hashSecret:identitySecret});
    if (!minimized.allowed) return { accepted:false,reason:minimized.reason };
    const observation = await repository.insertObservation({
      tenantId,userRefHash,purpose,payload:minimized.payload,
      sourceEventHash:minimized.payload.source_hash,createdAt:clock().toISOString(),
    });
    return { accepted:true,observationId:observation.id };
  };
  return {
    async captureForSubject({ tenantId,authenticatedSubjectId,event }) {
      const userRefHash = hashUserReference({ tenantId,subjectId:authenticatedSubjectId,secret:identitySecret });
      return capture({ tenantId,userRefHash,purpose:"quality_analysis",event });
    },
    capture,

    async analyzeNext({ tenantId }) {
      const observation = await repository.claimNextObservation(tenantId);
      if (!observation) return { processed:false,reason:"queue_empty" };
      try {
        await requireConsent(repository,{ tenantId,userRefHash:observation.user_ref_hash },"quality_analysis");
        const ragHits = await retrieveKnowledge(observation.minimized_payload.text);
        let modelAnalysis = { signals:[],claims:[] };
        let modelAnalysisFailed = false;
        if (analyze) {
          try { modelAnalysis = await analyze(observation.minimized_payload,ragHits) || modelAnalysis; }
          catch { modelAnalysisFailed = true; }
        }
        const fallbackSignals = extractInteractionSignals(observation.minimized_payload,{hashSecret:identitySecret});
        const allowedSignalLabels={
          user_correction:new Set(["response_misalignment"]),
          explicit_feedback:new Set(["reported_helpful","reported_unhelpful"]),
          retrieval_gap:new Set(["possible_knowledge_gap"]),
          intent_signal:new Set(["explicit_guidance_request"]),
        };
        const signalMap = new Map();
        const proposedSignals=Array.isArray(modelAnalysis.signals)?modelAnalysis.signals:[];
        for (const signal of [...fallbackSignals,...proposedSignals]) {
          const type=String(signal?.type || ""),label=String(signal?.label || "");
          if(!allowedSignalLabels[type]?.has(label)) continue;
          const key=type+":"+label;
          if (!signalMap.has(key)) signalMap.set(key,{
            type,label,weight:Math.max(0,Math.min(1,Number(signal?.weight)||0)),
            evidence_hash:keyedDigest({value:observation.minimized_payload.text,secret:identitySecret,purpose:"signal-evidence"}),
            provenance:{extractor:"rcls_hybrid_v1",evidence:"minimized_text_only"},clinical_claim:false,
          });
        }
        const candidates = [];
        for (const signal of signalMap.values()) {
          const candidate = await repository.upsertCandidate({
            tenantId,userRefHash:observation.user_ref_hash,
            candidateKey:[observation.id,signal.type,signal.label].join(":"),
            candidateType:signal.type,payload:signal,
            provenance:{ observationId:observation.id,tenantId,extractor:analyze && !modelAnalysisFailed ? "rcls_hybrid_v1" : "rcls_rules_v1" },
          });
          candidates.push(candidate);
        }
        const releaseId = await repository.getActiveReleaseId();
        const availableChunkIds = new Set(ragHits.map((chunk)=>chunk.id));
        const availableSourceIds = new Set(ragHits.flatMap((chunk)=>chunk.source_ids || []));
        const proposedClaims=Array.isArray(modelAnalysis.claims)?modelAnalysis.claims:[];
        for (const proposed of proposedClaims) {
          if(!proposed || typeof proposed!=="object") continue;
          const safeClaim=minimizeText(proposed.claim,600);
          if(safeClaim.length<12 || !inspectPrivacy(safeClaim).allowed) continue;
          const rationaleCandidate=minimizeText(proposed?.conflict_rationale || "Model-assisted inconsistency candidate; human review required.",600);
          const safeRationale=inspectPrivacy(rationaleCandidate).allowed
            ? rationaleCandidate : "Model-assisted inconsistency candidate; human review required.";
          const groundedClaim = {
            claim:safeClaim,
            related_chunk_ids:(Array.isArray(proposed.related_chunk_ids)?proposed.related_chunk_ids:[]).filter((id)=>availableChunkIds.has(id)),
            source_refs:(Array.isArray(proposed.source_refs)?proposed.source_refs:[]).filter((id)=>availableSourceIds.has(id)),
            possible_conflict:proposed.possible_conflict===true,
            confidence:Math.max(0,Math.min(1,Number(proposed.confidence)||0)),
            conflict_rationale:safeRationale,
          };
          const candidate = await repository.upsertCandidate({
            tenantId,userRefHash:observation.user_ref_hash,
            candidateKey:[observation.id,"knowledge_claim",keyedDigest({value:groundedClaim.claim,secret:identitySecret,purpose:"claim-key"})].join(":"),
            candidateType:"knowledge_claim",
            payload:{ ...groundedClaim,reviewStatus:"proposed",notClinicalTruth:true },
            provenance:{ observationId:observation.id,tenantId,extractor:"rcls_model_analysis",requiresHumanReview:true },
          });
          candidates.push(candidate);
          const comparison = compareCandidateToRag({ claim:groundedClaim.claim },ragHits);
          const conflicts = [...comparison.conflicts];
          if (!conflicts.length && groundedClaim.possible_conflict &&
              groundedClaim.source_refs.length && groundedClaim.related_chunk_ids.length) {
            const referenceChunk = ragHits.find((chunk)=>groundedClaim.related_chunk_ids.includes(chunk.id));
            conflicts.push({
              conflict_type:"semantic_possible_conflict",severity:"review",
              claim_candidate:groundedClaim.claim,
              claim_reference:String(referenceChunk?.title || groundedClaim.source_refs[0]),
              affected_chunk_ids:groundedClaim.related_chunk_ids,
              confidence:groundedClaim.confidence,
              rationale:groundedClaim.conflict_rationale,
              status:"open",
            });
          }
          if (releaseId) for (const conflict of conflicts) {
            await repository.createConflict({
              tenantId,userRefHash:observation.user_ref_hash,candidateId:candidate.id,releaseId,...conflict,
              source_refs:groundedClaim.source_refs || [],
            });
          }
        }
        await repository.finishObservation(observation.id,tenantId,"processed");
        return { processed:true,candidates:candidates.length,modelAnalysis:analyze && !modelAnalysisFailed ? "used" : "rules_fallback" };
      } catch (error) {
        const revoked = error?.code === "RCLS_CONSENT_REQUIRED";
        await repository.finishObservation(observation.id,tenantId,revoked ? "rejected" : "held");
        if (revoked) return { processed:false,reason:"consent_revoked" };
        throw error;
      }
    },
  };
}
