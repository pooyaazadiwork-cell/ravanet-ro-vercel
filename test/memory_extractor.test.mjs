import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMemoryExtractionMessages, parseMemoryExtraction, detectMemoryDuplicate
} from "../ro-live/server/memory_extractor.mjs";

const sourceId="11111111-1111-4111-8111-111111111111";
const otherId="22222222-2222-4222-8222-222222222222";
const messages=[
  {id:sourceId,role:"user",content:"ترجیح می‌دهم پاسخ‌ها کوتاه و روشن باشند."},
  {id:otherId,role:"assistant",content:"متوجه شدم."}
];

test("builds a bounded extraction prompt and treats transcript as untrusted data",()=>{
  const prompt=buildMemoryExtractionMessages(messages);
  assert.equal(prompt.length,2);
  assert.match(prompt[0].content,/untrusted quoted data/);
  assert.match(prompt[1].content,/ترجیح می‌دهم/);
});

test("accepts only high-confidence user-sourced proposals with valid kinds",()=>{
  const raw=JSON.stringify({candidates:[
    {kind:"preference",content:"پاسخ‌های کوتاه را ترجیح می‌دهد",sourceMessageId:sourceId,confidence:0.91},
    {kind:"goal",content:"هدف نامعتبر",sourceMessageId:otherId,confidence:0.95},
    {kind:"diagnosis",content:"تشخیص",sourceMessageId:sourceId,confidence:0.99},
    {kind:"goal",content:"حدس کم‌اطمینان",sourceMessageId:sourceId,confidence:0.4}
  ]});
  const result=parseMemoryExtraction(raw,messages);
  assert.equal(result.length,1);
  assert.equal(result[0].provenance,"user_reported");
  assert.equal(result[0].sourceMessageId,sourceId);
});

test("deduplicates normalized candidates and rejects secret-like content",()=>{
  const raw=JSON.stringify({candidates:[
    {kind:"preference",content:"  پاسخ‌های کوتاه را ترجیح می‌دهد ",sourceMessageId:sourceId,confidence:0.9},
    {kind:"preference",content:"پاسخ‌های کوتاه را ترجیح می‌دهد",sourceMessageId:sourceId,confidence:0.95},
    {kind:"user_reported_fact",content:"api_key: abcdefghijkl",sourceMessageId:sourceId,confidence:0.99}
  ]});
  assert.equal(parseMemoryExtraction(raw,messages).length,1);
});

test("filters sensitive details even when the model proposes them",()=>{
  const raw=JSON.stringify({candidates:[
    {kind:"user_reported_fact",content:"ایمیل من user@example.com است",sourceMessageId:sourceId,confidence:0.99},
    {kind:"user_reported_fact",content:"آدرس من خیابان آزادی پلاک ۱۲ است",sourceMessageId:sourceId,confidence:0.99},
    {kind:"preference",content:"پاسخ کوتاه را ترجیح می‌دهم",sourceMessageId:sourceId,confidence:0.9}
  ]});
  assert.equal(parseMemoryExtraction(raw,messages).length,1);
});

test("rejects malformed JSON and unexpected top-level keys",()=>{
  assert.throws(()=>parseMemoryExtraction("not json",messages),/memory_extraction_json_invalid/);
  assert.throws(()=>parseMemoryExtraction('{"candidates":[],"extra":true}',messages),/memory_extraction_schema_invalid/);
});

test("detects exact duplicates and possible same-kind conflicts",()=>{
  const existing=[{id:"memory-1",kind:"goal",content:"می‌خواهم هر روز مطالعه کنم",reviewStatus:"confirmed"}];
  assert.equal(detectMemoryDuplicate({
    kind:"goal",content:"می‌خواهم هر روز مطالعه کنم"
  },existing).type,"duplicate");
  assert.equal(detectMemoryDuplicate({
    kind:"goal",content:"می‌خواهم هر روز مطالعه کنم و ورزش کنم"
  },existing).type,"possible_conflict");
  assert.equal(detectMemoryDuplicate({
    kind:"preference",content:"می‌خواهم هر روز مطالعه کنم"
  },existing).type,"none");
});
