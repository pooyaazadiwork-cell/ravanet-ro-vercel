import { createHash } from "node:crypto";
import { requireConsent } from "./consent.mjs";
import { inspectPrivacy, minimizeText } from "./privacy.mjs";
import { buildTrainingDataset } from "./training_dataset_builder.mjs";
import { encryptDataset, decryptDataset } from "./dataset_vault.mjs";

export function createTrainingService(repository,{ encryptionKey = process.env.RCLS_DATASET_ENCRYPTION_KEY } = {}) {
  return {
    async submitCuratedExample({ tenantId,userRefHash,input,output,sourceRef }) {
      await requireConsent(repository,{ tenantId,userRefHash },"model_training");
      const cleanInput = minimizeText(input,1800);
      const cleanOutput = minimizeText(output,1800);
      if (!inspectPrivacy(cleanInput).allowed || !inspectPrivacy(cleanOutput).allowed) {
        return { accepted:false,reason:"privacy_or_crisis_gate" };
      }
      if (cleanInput.length < 8 || cleanOutput.length < 8) return { accepted:false,reason:"insufficient_content" };
      const row = await repository.addTrainingExample({
        tenantId,userRefHash,inputText:cleanInput,outputText:cleanOutput,
        sourceRef:String(sourceRef || "human_curated").slice(0,300),
      });
      return { accepted:true,id:row.id,status:row.review_status };
    },

    async reviewExample(input) {
      if (!["privacy_reviewer","clinical_reviewer"].includes(input.reviewerRole)) throw new Error("privacy_and_clinical_reviewers_required");
      if (!["approve","reject"].includes(input.decision)) throw new Error("invalid_training_example_decision");
      if (String(input.rationale || "").trim().length < 12) throw new Error("review_rationale_too_short");
      return repository.reviewTrainingExample({ ...input,rationale:String(input.rationale).slice(0,2000) });
    },

    async buildDataset({ tenantId,version,policyVersion,minimumExamples = 100 }) {
      const examples = await repository.listApprovedTrainingExamples(tenantId);
      const built = buildTrainingDataset({ examples,version,policyVersion,minimumExamples });
      if (!built.manifest.eligibleForTraining) {
        return { eligible:false,manifest:built.manifest,rejected:built.rejected };
      }
      const encrypted = encryptDataset(built.content,encryptionKey);
      const saved = await repository.saveTrainingDataset({
        version,manifest:built.manifest,contentSha256:built.contentSha256,
        consentAudit:{ policyVersion,uniqueUsers:built.manifest.counts.uniqueUsers,allExamplesReviewed:true },
        encrypted,
      });
      return { eligible:true,datasetId:saved.id,manifest:built.manifest,contentSha256:built.contentSha256,rejected:built.rejected };
    },

    async reviewDataset(input) {
      if (!["privacy_reviewer","clinical_reviewer","model_owner"].includes(input.reviewerRole)) throw new Error("three_party_dataset_review_required");
      if (!["approve","reject"].includes(input.decision)) throw new Error("invalid_dataset_decision");
      if (String(input.rationale || "").trim().length < 12) throw new Error("review_rationale_too_short");
      return repository.reviewTrainingDataset({ ...input,rationale:String(input.rationale).slice(0,2000) });
    },

    async exportApprovedDataset({ datasetId }) {
      const record = await repository.getApprovedTrainingDataset(datasetId);
      if (!record) throw new Error("dataset_not_approved");
      const content = decryptDataset(record,encryptionKey);
      const digest = createHash("sha256").update(content).digest("hex");
      if (digest !== record.content_sha256) throw new Error("dataset_integrity_check_failed");
      return { version:record.version,manifest:record.manifest,content,contentSha256:digest };
    },
  };
}
