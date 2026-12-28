import { initializeRclsRuntime } from "./runtime.mjs";

async function main() {
  const runtime=await initializeRclsRuntime();
  if(!runtime.enabled) throw new Error("rcls_worker_runtime_unavailable:"+runtime.reason);
  const action=String(process.env.RCLS_WORKER_ACTION || "");
  try {
    if(action==="analyze") {
      const maxJobs=Math.max(1,Math.min(Number(process.env.RCLS_WORKER_MAX_JOBS)||10,100));
      const results=[];
      for(let i=0;i<maxJobs;i++) {
        const result=await runtime.service.analyzeNext();
        results.push(result);
        if(!result.processed) break;
      }
      process.stdout.write(JSON.stringify({action,processed:results.filter((x)=>x.processed).length,results})+"\n");
      return;
    }
    if(action==="aggregate") {
      const result=await runtime.aggregateService.aggregate({
        tenantId:runtime.tenantId,
        windowDays:Number(process.env.RCLS_AGGREGATE_WINDOW_DAYS)||30,
        minimumUsers:Number(process.env.RCLS_AGGREGATE_MINIMUM_USERS)||5,
      });
      process.stdout.write(JSON.stringify({action,result})+"\n");
      return;
    }
    if(action==="retention") {
      const result=await runtime.retentionService.purgeExpired();
      process.stdout.write(JSON.stringify({action,result})+"\n");
      return;
    }
    throw new Error("RCLS_WORKER_ACTION_must_be_analyze_aggregate_or_retention");
  } finally {
    await runtime.close();
  }
}

main().catch((error)=>{
  process.stderr.write(String(error?.message || error)+"\n");
  process.exitCode=1;
});
