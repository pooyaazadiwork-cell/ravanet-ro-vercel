import { requireConsent } from "./consent.mjs";
import { inspectPrivacy, minimizeText } from "./privacy.mjs";
import { buildTrainingDataset } from "./training_dataset_builder.mjs";

export function createTrainingService(repository) {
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

    async buildDataset({ tenantId,version,policyVersion,minimumExamples = 100 }) {
      const examples = await repository.listApprovedTrainingExamples(tenantId);
      return buildTrainingDataset({ examples,version,policyVersion,minimumExamples });
    },
  };
}
