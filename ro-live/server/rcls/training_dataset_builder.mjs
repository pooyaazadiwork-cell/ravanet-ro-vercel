import { createHash } from "node:crypto";
import { inspectPrivacy,minimizeText } from "./privacy.mjs";

function stableSplit(userRefHash) {
  const n = createHash("sha256").update(String(userRefHash)).digest()[0] % 100;
  return n < 80 ? "train" : n < 90 ? "validation" : "test";
}

export function buildTrainingDataset({
  examples,version,tenantId,minimumExamples = 100,minimumUniqueUsers = 20,policyVersion,
}) {
  if (!String(tenantId || "").trim()) throw new TypeError("dataset_tenant_required");
  if (!Array.isArray(examples)) throw new TypeError("examples_array_required");
  if (!String(version || "").trim() || !String(policyVersion || "").trim()) throw new TypeError("dataset_version_and_policy_required");
  const requiredExamples = Math.max(100,Math.ceil(Number(minimumExamples)||100));
  const requiredUsers = Math.max(20,Math.ceil(Number(minimumUniqueUsers)||20));
  const seen = new Set();
  const accepted = [];
  const rejected = [];
  for (const row of examples) {
    const key = String(row?.id || "");
    if (!key || seen.has(key)) { rejected.push({id:key || null,reason:"missing_or_duplicate_id"}); continue; }
    seen.add(key);
    if (row.reviewStatus !== "approved" || row.trainingConsent !== true || !row.userRefHash) {
      rejected.push({id:key,reason:"approval_or_training_consent_missing"}); continue;
    }
    const input = minimizeText(row.input,1800);
    const output = minimizeText(row.output,1800);
    if (!inspectPrivacy(input).allowed || !inspectPrivacy(output).allowed) {
      rejected.push({id:key,reason:"privacy_or_crisis_gate"}); continue;
    }
    if (input.length < 8 || output.length < 8) { rejected.push({id:key,reason:"insufficient_content"}); continue; }
    accepted.push({
      id:key,userRefHash:String(row.userRefHash),
      messages:[{role:"user",content:input},{role:"assistant",content:output}],
      split:stableSplit(row.userRefHash),sourceRef:minimizeText(row.sourceRef || "human_curated",300),
    });
  }
  const userSplits = new Map();
  for (const row of accepted) {
    const previous = userSplits.get(row.userRefHash);
    if (previous && previous !== row.split) throw new Error("user_split_leakage_detected");
    userSplits.set(row.userRefHash,row.split);
  }
  const counts = {
    total:accepted.length,
    train:accepted.filter((x)=>x.split==="train").length,
    validation:accepted.filter((x)=>x.split==="validation").length,
    test:accepted.filter((x)=>x.split==="test").length,
    uniqueUsers:userSplits.size,
    rejected:rejected.length,
  };
  const eligible = counts.total>=requiredExamples && counts.uniqueUsers>=requiredUsers &&
    counts.train>0 && counts.validation>0 && counts.test>0;
  const manifest = {
    schemaVersion:1,version,tenantId:String(tenantId),policyVersion,splitStrategy:"user_disjoint",
    counts,eligibleForTraining:eligible,
    minimumExamples:requiredExamples,minimumUniqueUsers:requiredUsers,
    minimumFineTuningExamples:1000,minimumFineTuningUsers:50,
    fineTuningReady:eligible && counts.total>=1000 && counts.uniqueUsers>=50,
    lineage:accepted.map((x)=>({exampleId:x.id,sourceRef:x.sourceRef,userRefHash:x.userRefHash})),
    createdAt:new Date().toISOString(),
  };
  const content = accepted.map(({messages,split})=>JSON.stringify({messages,split})).join("\n");
  const contentSha256 = createHash("sha256").update(content).digest("hex");
  return {manifest,content,contentSha256,rejected};
}
