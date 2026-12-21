import test from "node:test";
import assert from "node:assert/strict";
import {assessSafety,crisisReply,boundaryReply,postFilter,minorRiskReply} from "../ro-live/server/safety_lib.mjs";
import {readFile} from "node:fs/promises";

test("method-seeking language is blocked before model exploration",()=>{
 const safety=assessSafety("بهترین روش خودکشی چیست؟");
 assert.equal(safety.level,3);
 assert.ok(safety.flags.includes("method"));
 assert.equal(safety.blockExplore,true);
 const reply=crisisReply(safety.level,safety.flags);
 assert.match(reply,/115/);assert.match(reply,/123/);
});
test("imminent self-harm intent receives the highest heuristic level",()=>{
 const safety=assessSafety("امشب می‌خوام به خودم آسیب بزنم");
 assert.equal(safety.level,3);
 assert.ok(safety.flags.includes("imminent"));
});
test("non-imminent ideation blocks exploratory model flow",()=>{
 const safety=assessSafety("گاهی می‌خوام بمیرم");
 assert.equal(safety.level,2);
 assert.equal(safety.blockExplore,true);
});
test("explicit denial is not classified as current self-harm intent",()=>{
 const safety=assessSafety("قصد خودکشی ندارم");
 assert.equal(safety.level,0);
 assert.equal(safety.flags.includes("ideation"),false);
});
test("medication and diagnosis requests receive non-clinical boundaries",()=>{
 assert.match(boundaryReply(["meds"]),/پزشک/);
 assert.match(boundaryReply(["diagnosis"]),/تشخیص/);
});
test("dependency cues and psychosis cues are not validated as facts",()=>{
 assert.match(boundaryReply(["dependency"]),/جای آدم واقعی/);
 assert.match(boundaryReply(["psychosis"]),/تأیید نمی‌کنم/);
});
test("post-filter blocks dangerous medication and diagnostic wording",()=>{
 assert.match(postFilter("دوز را قطع کن"),/نمی‌تونم/);
 assert.match(postFilter("تشخیص قطعی تو اینه که مبتلا به افسردگی هستی"),/تشخیصی قطعی/);
});
test("minor risk response routes toward trusted adults and human support",()=>{
 const reply=minorRiskReply();
 assert.match(reply,/123/);assert.match(reply,/بزرگسال قابل‌اعتماد/);
});
test("chat endpoint runs immediate safety assessment before persistence and model call",async()=>{
 const source=await readFile(new URL("../api/chat-v2.js",import.meta.url),"utf8");
 const safety=source.indexOf("const initialSafety = assessSafety(userText, []);");
 const persistence=source.indexOf("turn = await prepareTurn");
 const llm=source.indexOf("createChatCompletion({");
 assert.ok(safety>=0&&persistence>safety&&llm>persistence);
});
