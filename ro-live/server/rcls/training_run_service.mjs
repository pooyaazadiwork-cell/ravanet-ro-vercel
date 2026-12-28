const STATUSES = new Set(["planned","queued","running","completed","failed","cancelled","blocked"]);
function normalizeStatus(value) {
  const status = String(value || "").toLowerCase();
  if (["succeeded","success","completed"].includes(status)) return "completed";
  if (["canceled","cancelled"].includes(status)) return "cancelled";
  if (["pending","validating_files","queued","submitted"].includes(status)) return "queued";
  if (["running","in_progress"].includes(status)) return "running";
  if (["failed","error"].includes(status)) return "failed";
  return STATUSES.has(status) ? status : "running";
}

export function createTrainingRunService({repository,trainingService,providerAdapter,providerName}) {
  if (!repository || !trainingService || !providerAdapter) throw new TypeError("training_run_dependencies_required");
  if (!providerName) throw new TypeError("training_provider_name_required");
  return {
    async submit({datasetId,tenantId,baseModel,config = {},actorRef}) {
      const dataset = await trainingService.exportApprovedDataset({datasetId,tenantId});
      const run = await repository.createTrainingRun({
        datasetId,tenantId,provider:providerName,baseModel,config,actorRef:actorRef || "model-owner",
      });
      try {
        const job = await providerAdapter.submit({
          dataset:{...dataset,status:"approved"},
          approval:{privacy:true,clinical:true,modelOwner:true},
          baseModel,config,
        });
        const jobId = String(job?.id || job?.job_id || job?.jobId || "");
        if (!jobId) throw new Error("provider_job_id_missing");
        const current = await repository.getTrainingRun(run.id,tenantId);
        if (current?.status === "blocked") {
          if (typeof providerAdapter.cancel === "function") await providerAdapter.cancel(jobId).catch(()=>{});
          throw new Error("training_dataset_revoked_during_submission");
        }
        const status = normalizeStatus(job.status || "queued");
        return repository.updateTrainingRun({
          id:run.id,tenantId,status,artifactRef:jobId,metrics:job.metrics || null,actorRef:actorRef || "model-owner",
        });
      } catch (error) {
        const current = await repository.getTrainingRun(run.id,tenantId);
        if (current && !["blocked","completed","cancelled","failed"].includes(current.status)) {
          await repository.updateTrainingRun({
            id:run.id,tenantId,status:"failed",metrics:{error:String(error?.message || error).slice(0,240)},
            actorRef:actorRef || "model-owner",
          });
        }
        throw error;
      }
    },

    async sync({runId,tenantId,actorRef}) {
      const run = await repository.getTrainingRun(runId,tenantId);
      if (!run) throw new Error("training_run_not_found");
      if (run.status === "blocked" && run.artifact_ref && typeof providerAdapter.cancel === "function") {
        await providerAdapter.cancel(run.artifact_ref).catch(()=>{});
        return run;
      }
      if (!run.artifact_ref || ["completed","failed","cancelled","blocked"].includes(run.status)) return run;
      const job = await providerAdapter.getJob(run.artifact_ref);
      return repository.updateTrainingRun({
        id:runId,tenantId,status:normalizeStatus(job?.status),
        metrics:job?.metrics || null,artifactRef:run.artifact_ref,actorRef:actorRef || "model-owner",
      });
    },

    async cancel({runId,tenantId,actorRef}) {
      const run = await repository.getTrainingRun(runId,tenantId);
      if (!run) throw new Error("training_run_not_found");
      if (!["planned","queued","running"].includes(run.status)) throw new Error("training_run_not_cancellable");
      if (run.artifact_ref) {
        if (typeof providerAdapter.cancel !== "function") throw new Error("provider_cancellation_not_supported");
        await providerAdapter.cancel(run.artifact_ref);
      }
      return repository.updateTrainingRun({
        id:runId,tenantId,status:"cancelled",artifactRef:run.artifact_ref,actorRef:actorRef || "model-owner",
      });
    },
  };
}
