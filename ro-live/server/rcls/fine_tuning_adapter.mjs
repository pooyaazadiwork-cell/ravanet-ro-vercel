export function createFineTuningAdapter(provider) {
  if (!provider || typeof provider.createJob !== "function" || typeof provider.getJob !== "function") {
    throw new TypeError("provider_must_implement_createJob_and_getJob");
  }
  return {
    async submit({ dataset, approval, baseModel, config = {} }) {
      const manifest=dataset?.manifest || {};
      const counts=manifest.counts || {};
      const fineTuningMinimumExamples=Math.max(1000,Number(manifest.minimumExamples)||1000);
      const fineTuningMinimumUsers=Math.max(50,Number(manifest.minimumUniqueUsers)||50);
      if (!manifest.eligibleForTraining || manifest.fineTuningReady!==true ||
          Number(counts.total||0)<fineTuningMinimumExamples ||
          Number(counts.uniqueUsers||0)<fineTuningMinimumUsers) {
        throw new Error("fine_tuning_dataset_threshold_not_met");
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
