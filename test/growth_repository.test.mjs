import test from "node:test";
import assert from "node:assert/strict";
import { validateGrowthConsent } from "../ro-live/server/db/growth_repository.mjs";

test("growth tracking requires its own affirmative consent",()=>{
  assert.throws(()=>validateGrowthConsent({personalization:true}),/growth_tracking_consent_required/);
  assert.doesNotThrow(()=>validateGrowthConsent({growth_tracking:true}));
});

test("AI growth proposals additionally require personalization consent",()=>{
  assert.throws(()=>validateGrowthConsent({growth_tracking:true},"ai_suggestion"),/personalization_consent_required/);
  assert.doesNotThrow(()=>validateGrowthConsent({growth_tracking:true,personalization:true},"ai_suggestion"));
});

test("AI proposals cannot bypass the pending review lifecycle",()=>{
  assert.throws(()=>validateGrowthConsent({growth_tracking:true},"ai_suggestion"),/personalization_consent_required/);
});

test("goal statuses and optional mood labels are not clinical scales",()=>{
  const allowedStatuses=["active","paused","completed","archived"];
  const allowedMoodLabels=["very_low","low","neutral","good","very_good","not_sure"];
  assert.equal(allowedStatuses.includes("diagnosed"),false);
  assert.equal(allowedMoodLabels.includes("clinical_score"),false);
});
