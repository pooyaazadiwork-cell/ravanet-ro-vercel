import { requireConsent } from "./consent.mjs";
import { minimizeConversation } from "./privacy.mjs";
import { extractInteractionSignals } from "./insight_extractor.mjs";
import { compareCandidateToRag } from "./contradiction_detector.mjs";
import { hashUserReference } from "./identity.mjs";

export function createRclsService({ repository, getKnowledgeChunks, identitySecret = process.env.RCLS_IDENTITY_HMAC_KEY, clock = () => new Date() }) {
  if (!repository) throw new TypeError("rcls_repository_required");
  return {
    async capture({ tenantId, userRefHash, purpose = "quality_analysis", event }) {
      if (purpose !== "quality_analysis") throw new Error("capture_pipeline_only_accepts_quality_analysis_consent");
      await requireConsent(repository, { tenantId, userRefHash }, purpose);
      const minimized = minimizeConversation(event);
      if (!minimized.allowed) return { accepted: false, reason: minimized.reason };
      const observation = await repository.insertObservation({
        tenantId, userRefHash, purpose, payload: minimized.payload,
        sourceEventHash: minimized.payload.source_hash, createdAt: clock().toISOString(),
      });
      return { accepted: true, observationId: observation.id };
    },

    async analyzeNext({ tenantId }) {
      const observation = await repository.claimNextObservation(tenantId);
      if (!observation) return { processed: false, reason: "queue_empty" };
      try {
        await requireConsent(repository, { tenantId, userRefHash: observation.user_ref_hash }, "quality_analysis");
        const signals = extractInteractionSignals(observation.minimized_payload);
        const candidates = [];
        for (const signal of signals) {
          const candidate = await repository.upsertCandidate({
            candidateKey: [observation.id, signal.type, signal.label].join(":"),
            candidateType: signal.type === "retrieval_gap" ? "retrieval_gap" : "behavior_pattern",
            payload: signal,
            provenance: { observationId: observation.id, extractor: "rcls_rules_v1" },
          });
          candidates.push(candidate);
          if (signal.type === "retrieval_gap") {
            const comparison = compareCandidateToRag({
              claim: signal.label + " " + observation.minimized_payload.text,
            }, getKnowledgeChunks());
            const releaseId = await repository.getActiveReleaseId();
            if (releaseId) for (const conflict of comparison.conflicts) {
              await repository.createConflict({ candidateId: candidate.id, releaseId, ...conflict });
            }
          }
        }
        await repository.finishObservation(observation.id, tenantId, "processed");
        return { processed: true, candidates: candidates.length };
      } catch (error) {
        const revoked = error?.code === "RCLS_CONSENT_REQUIRED";
        await repository.finishObservation(observation.id, tenantId, revoked ? "rejected" : "held");
        if (revoked) return { processed: false, reason: "consent_revoked" };
        throw error;
      }
    },
  };
}
