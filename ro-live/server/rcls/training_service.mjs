import { createHash } from "node:crypto";
import { requireConsent } from "./consent.mjs";
import { inspectPrivacy,minimizeText } from "./privacy.mjs";
import { buildTrainingDataset } from "./training_dataset_builder.mjs";
import { createHash } from "node:crypto";
import { encryptDataset,decryptDataset } from "./dataset_vault.mjs";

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
      const encrypted = encryptDataset(JSON.stringify({input:cleanInput,output:cleanOutput}),encryptionKey);
      const row = await repository.addTrainingExample({
        tenantId,userRefHash,encrypted,sourceRef:minimizeText(String(sourceRef || "human_curated"),300),
      });
      return { accepted:true,id:row.id,status:row.review_status };
    },

    async listPendingExamples({ tenantId,limit = 50 }) {
      const rows = await repository.listPendingTrainingExamples(tenantId,limit);
      return rows.map((row) => {
        const payload = JSON.parse(decryptDataset({
          encrypted_content:row.encrypted_payload,encryption_iv:row.encryption_iv,encryption_tag:row.encryption_tag,
        },encryptionKey));
        return {
          id:row.id,sourceRef:row.source_ref,createdAt:row.created_at,
          input:payload.input,output:payload.output,
          reviewStatus:row.review_status,
        };
      });
    },

    async reviewExample(input) {
      if (!["privacy_reviewer","clinical_reviewer"].includes(input.reviewerRole)) throw new Error("privacy_and_clinical_reviewers_required");
      if (!["approve","reject"].includes(input.decision)) throw new Error("invalid_training_example_decision");
      if (minimizeText(input.rationale,2000).trim().length < 12) throw new Error("review_rationale_too_short");
      return repository.reviewTrainingExample({ ...input,rationale:minimizeText(input.rationale,2000) });
    },

    async buildDataset({ tenantId,version,policyVersion,minimumExamples = 100,minimumUniqueUsers = 20 }) {
      const encryptedRows = await repository.listApprovedTrainingExamples(tenantId);
      const examples = [];
      for (const row of encryptedRows) {
        let payload;
        try {
          payload = JSON.parse(decryptDataset({
            encrypted_content:row.encrypted_payload,encryption_iv:row.encryption_iv,encryption_tag:row.encryption_tag,
          },encryptionKey));
        } catch {
          throw new Error("training_example_decryption_failed:" + row.id);
        }
        examples.push({
          id:row.id,userRefHash:row.user_ref_hash,sourceRef:row.sourceRef,
          reviewStatus:row.reviewStatus,trainingConsent:row.trainingConsent,
          input:payload.input,output:payload.output,
        });
      }
      const built = buildTrainingDataset({ examples,version,tenantId,policyVersion,minimumExamples,minimumUniqueUsers });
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
      const rationale = minimizeText(input.rationale,2000);
      if (rationale.trim().length < 12) throw new Error("review_rationale_too_short");
      return repository.reviewTrainingDataset({ ...input,rationale });
    },

    async exportApprovedDataset({ datasetId,tenantId }) {
      const record = await repository.getApprovedTrainingDataset(datasetId,tenantId);
      if (!record) throw new Error("dataset_not_approved");
      const content = decryptDataset(record,encryptionKey);
      const digest = createHash("sha256").update(content).digest("hex");
      if (digest !== record.content_sha256) throw new Error("dataset_integrity_check_failed");
      return { version:record.version,manifest:record.manifest,content,contentSha256:digest };
    },
  };
}
