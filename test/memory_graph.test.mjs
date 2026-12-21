import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("memory graph schema enforces owner-scoped links and RLS",async()=>{
 const sql=await readFile(new URL("../db/migrations/0007_memory_graph.sql",import.meta.url),"utf8");
 for(const term of ["memory_links","related_to","supports","contrasts_with","evolves_from","about_goal","ENABLE ROW LEVEL SECURITY","FORCE ROW LEVEL SECURITY","source_memory_id,user_id","target_memory_id,user_id"])assert.ok(sql.includes(term),term);
});
test("graph repository requires both memory and personalization consent",async()=>{
 const source=await readFile(new URL("../ro-live/server/db/memory_graph_repository.mjs",import.meta.url),"utf8");
 for(const term of ["memory_storage","personalization","review_status='confirmed'","sensitivity='normal'","withIdentityTransaction","decryptSensitiveText","memory_link_self_reference"])assert.ok(source.includes(term),term);
});
test("graph API uses signed identity, origin protection and rate limiting",async()=>{
 const source=await readFile(new URL("../api/brain.js",import.meta.url),"utf8");
 for(const term of ["verifyIdentityAssertion","isOriginAllowed","checkChatRateLimit","Cache-Control","createMemoryLink","deleteMemoryLink"])assert.ok(source.includes(term),term);
});
