import test from "node:test";
import assert from "node:assert/strict";
import { validateMemoryCandidate } from "../ro-live/server/db/memory_repository.mjs";

test("accepts bounded, typed memory candidates but leaves them unconfirmed",()=>{
  const item=validateMemoryCandidate({
    kind:"ai_observation",
    content:"به نظر می‌رسد فشار کاری روی انرژی او اثر گذاشته باشد.",
    provenance:"ai_observation",
    sensitivity:"normal",
    confidence:0.72
  });
  assert.equal(item.provenance,"ai_observation");
  assert.equal(item.sensitivity,"normal");
  assert.equal(item.confidence,0.72);
});

test("rejects blocked sensitivity and unknown provenance",()=>{
  assert.throws(()=>validateMemoryCandidate({
    kind:"ai_observation",content:"private",sensitivity:"blocked"
  }),/memory_sensitivity_blocked/);
  assert.throws(()=>validateMemoryCandidate({
    kind:"ai_observation",content:"private",provenance:"diagnosis"
  }),/invalid_memory_provenance/);
});

test("rejects invalid kinds, empty content and invalid source identifiers",()=>{
  assert.throws(()=>validateMemoryCandidate({kind:"diagnosis",content:"x"}),/invalid_memory_kind/);
  assert.throws(()=>validateMemoryCandidate({kind:"goal",content:"  "}),/memory_content_required/);
  assert.throws(()=>validateMemoryCandidate({
    kind:"goal",content:"هدف",sourceMessageId:"not-a-uuid"
  }),/invalid_memory_source_message/);
});

test("rejects confidence outside the normalized interval",()=>{
  assert.throws(()=>validateMemoryCandidate({
    kind:"goal",content:"هدف",confidence:1.2
  }),/invalid_memory_confidence/);
});

test("reserves professional provenance for a separately trusted adapter",()=>{
  assert.throws(()=>validateMemoryCandidate({
    kind:"professional_information",content:"verified note",provenance:"professional"
  }),/professional_provenance_requires_trusted_adapter/);
  const trusted=validateMemoryCandidate({
    kind:"professional_information",content:"verified note",provenance:"professional"
  },{allowProfessional:true});
  assert.equal(trusted.provenance,"professional");
});
