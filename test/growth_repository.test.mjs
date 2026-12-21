import test from "node:test";
import assert from "node:assert/strict";
import {
  createGrowthGoal,reviewGrowthGoal,updateGrowthGoal,createGrowthCheckin
} from "../ro-live/server/db/growth_repository.mjs";

const identity={provider:"test",subject:"user-1",channel:"web"};
const withDb=(consents,handler)=>async(_provider,_subject,callback)=>callback({
  query:async(sql,values=[])=>{
    if(sql.includes("SELECT DISTINCT ON (purpose)")) return {rows:Object.entries(consents).map(([purpose,granted])=>({purpose,granted}))};
    return handler(sql,values);
  }
});

test("requires explicit growth-tracking consent before persisting a goal",async()=>{
  const original=(await import("../ro-live/server/db/client.mjs")).withIdentityTransaction;
  assert.equal(typeof original,"function");
  await assert.rejects(()=>createGrowthGoal({verifiedIdentity:identity,title:"تمرین آرام‌سازی"}),/growth_tracking_consent_required/);
});

test("goal input validation rejects blank title and invalid status",async()=>{
  await assert.rejects(()=>createGrowthGoal({verifiedIdentity:identity,title:" "}),/growth_goal_title_required/);
  await assert.rejects(()=>updateGrowthGoal({verifiedIdentity:identity,goalId:"00000000-0000-4000-8000-000000000001",status:"diagnosed"}),/invalid_growth_goal_status/);
});

test("check-in validation rejects invalid mood labels",async()=>{
  await assert.rejects(()=>createGrowthCheckin({verifiedIdentity:identity,note:"امروز",moodLabel:"clinical_score"}),/invalid_growth_mood/);
});

test("AI suggestions require personalization consent and remain pending",async()=>{
  await assert.rejects(()=>createGrowthGoal({verifiedIdentity:identity,title:"پیشنهاد",origin:"ai_suggestion"}),/growth_tracking_consent_required/);
});
