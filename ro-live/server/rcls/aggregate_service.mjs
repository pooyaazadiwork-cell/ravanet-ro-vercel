import { createHash } from "node:crypto";

export function createAggregateService(repository) {
  return {
    async aggregate({ tenantId,windowDays = 30,minimumUsers = 5 }) {
      const days = Math.max(7,Math.min(90,Number(windowDays)||30));
      const threshold = Math.max(5,Math.min(100,Number(minimumUsers)||5));
      const signals = await repository.listSignalAggregates({tenantId,windowDays:days,minimumUsers:threshold});
      const candidates = [];
      for (const signal of signals) {
        const keyHash = createHash("sha256").update(signal.candidate_type+":"+signal.label).digest("hex").slice(0,20);
        const key = ["aggregate",tenantId,days,keyHash].join(":");
        const row = await repository.upsertAggregateCandidate({
          candidateKey:key,
          candidateType:"aggregate_pattern",
          payload:{
            label:signal.label,signalType:signal.candidate_type,
            observations:Number(signal.observations),distinctUsers:Number(signal.distinct_users),
            windowDays:days,minimumUsers:threshold,clinicalClaim:false,
            aggregateOnly:true,requiresHumanReview:true,
          },
          provenance:{
            source:"cross_user_aggregate",tenantId,
            windowStart:signal.window_start,generatedAt:new Date().toISOString(),
          },
        });
        if (row) candidates.push(row);
      }
      return {windowDays:days,minimumUsers:threshold,signals:signals.length,candidates};
    },
    list:({tenantId,windowDays=30,minimumUsers=5}) =>
      repository.listSignalAggregates({
        tenantId,windowDays:Math.max(7,Math.min(90,Number(windowDays)||30)),
        minimumUsers:Math.max(5,Math.min(100,Number(minimumUsers)||5)),
      }),
  };
}
