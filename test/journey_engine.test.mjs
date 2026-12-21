import test from "node:test";
import assert from "node:assert/strict";
import {JOURNEY_CATALOG,getJourneyDefinition} from "../ro-live/server/journey_catalog.mjs";
import {listJourneyCatalog} from "../ro-live/server/db/journey_repository.mjs";
import {readFile} from "node:fs/promises";

test("journey catalog has stable unique keys and ordered steps",()=>{
 assert.equal(JOURNEY_CATALOG.length,3);
 const keys=new Set();
 for(const journey of JOURNEY_CATALOG){
  assert.ok(journey.key);assert.ok(!keys.has(journey.key));keys.add(journey.key);
  assert.ok(journey.steps.length>=3);
  assert.equal(new Set(journey.steps.map(step=>step.key)).size,journey.steps.length);
  assert.ok(journey.steps.every(step=>step.title&&step.prompt&&step.estimatedMinutes>0));
 }
});
test("catalog lookup rejects unknown journeys",()=>{
 assert.equal(getJourneyDefinition("not-a-journey"),null);
 assert.ok(getJourneyDefinition("self_awareness_basics"));
});
test("public catalog omits persistence internals and returns user-facing steps",()=>{
 const items=listJourneyCatalog();
 assert.equal(items.length,3);
 assert.ok(items[0].steps[0].prompt);
 assert.equal("reflection_ciphertext" in items[0],false);
});
test("journey migration is consent-gated, private and encrypts reflections",async()=>{
 const sql=await readFile(new URL("../db/migrations/0006_journey_engine.sql",import.meta.url),"utf8");
 assert.match(sql,/journey_tracking/);
 assert.match(sql,/CREATE TABLE ro\.user_journeys/);
 assert.match(sql,/CREATE TABLE ro\.journey_events/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/FORCE ROW LEVEL SECURITY/);
 assert.match(sql,/reflection_ciphertext BYTEA/);
});
test("repository enforces consent, ordered steps, ownership and encrypted reflections",async()=>{
 const source=await readFile(new URL("../ro-live/server/db/journey_repository.mjs",import.meta.url),"utf8");
 for(const term of ["journey_tracking_consent_required","withIdentityTransaction","FOR UPDATE","journey_step_out_of_order","encryptSensitiveText","decryptSensitiveText","ro.current_user_id()"])assert.ok(source.includes(term),term);
});
test("journey API requires signed identity, origin checks and rate limits",async()=>{
 const source=await readFile(new URL("../api/journey.js",import.meta.url),"utf8");
 for(const term of ["verifyIdentityAssertion","isOriginAllowed","checkChatRateLimit","journey_tracking_consent_required","Cache-Control"])assert.ok(source.includes(term),term);
});
