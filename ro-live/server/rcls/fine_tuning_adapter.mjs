export function createFineTuningAdapter(provider) {
  if (!provider || typeof provider.createJob !== "function" || typeof provider.getJob !== "function") {
    throw new TypeError("provider_must_implement_createJob_and_getJob");
  }
  return {
    async submit({ dataset, approval, baseModel, config = {} }) {
      if (!dataset?.manifest?.eligibleForTraining || dataset.manifest.counts?.total < dataset.manifest.minimumExamples) {
        throw new Error("dataset_below_training_threshold");
      }
      if (dataset.status !== "approved" || approval?.privacy !== true || approval?.clinical !== true || approval?.modelOwner !== true) {
        throw new Error("dataset_and_three_party_approval_required");
      }
      if (!String(baseModel || "").trim()) throw new TypeError("base_model_required");
      return provider.createJob({
        datasetContent: dataset.content,
        baseModel,
        config,
        metadata: { datasetVersion: dataset.manifest.version, datasetSha256: dataset.contentSha256 },
      });
    },
    getJob: (id) => provider.getJob(id),
    cancel: async (id) => {
      if (typeof provider.cancelJob !== "function") throw new Error("provider_cancellation_not_supported");
      return provider.cancelJob(id);
    },
  };
}
