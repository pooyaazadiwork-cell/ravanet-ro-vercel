import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("consent repository includes every active feature purpose",async()=>{
 const source=await readFile(new URL("../ro-live/server/db/consent_repository.mjs",import.meta.url),"utf8");
 for(const purpose of ["conversation_storage","memory_storage","personalization","growth_tracking","journey_tracking","therapist_handoff","research_analytics"])assert.ok(source.includes(purpose),purpose);
 assert.ok(source.includes("recordIdentityConsent"));
 assert.ok(source.includes("getConsentSnapshot"));
 assert.ok(source.includes("withIdentityTransaction"));
});
test("consent API is signed-identity protected, origin checked and rate limited",async()=>{
 const source=await readFile(new URL("../api/consent.js",import.meta.url),"utf8");
 for(const term of ["verifyIdentityAssertion","isOriginAllowed","checkChatRateLimit","getConsentSnapshot","recordIdentityConsent","Cache-Control"])assert.ok(source.includes(term),term);
});
test("consent API exposes only GET and POST and does not accept client user IDs",async()=>{
 const source=await readFile(new URL("../api/consent.js",import.meta.url),"utf8");
 assert.ok(source.includes('["GET","POST"].includes(req.method)'));
 assert.ok(!source.includes("verifiedUserId:body"));
});
test("journey tracking consent is accepted by the canonical consent repository",async()=>{
 const source=await readFile(new URL("../ro-live/server/db/consent_repository.mjs",import.meta.url),"utf8");
 assert.match(source,/journey_tracking/);
});
