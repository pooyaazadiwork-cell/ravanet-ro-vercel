import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRoTurn, buildRoReasoningDirective, buildSecondBrainContext } from "./clinical_reasoning.mjs";
import { assessSafety } from "./safety_lib.mjs";
import { retrieve, formatContext, ragStats, reciprocalRankFusion } from "./rag/retrieve.mjs";

test("Ro gives direct guidance when the user explicitly asks", () => {
  assert.equal(analyzeRoTurn("به نظرت با مدیرم چیکار کنم؟").intent, "advise");
});
test("Ro respects a request to only listen", () => {
  assert.equal(analyzeRoTurn("فعلاً فقط گوش کن، نصیحت نمی‌خوام").intent, "listen");
});
test("Ro offers a single practical exercise when requested", () => {
  assert.equal(analyzeRoTurn("یه تمرین عملی بهم بده").intent, "practice");
  assert.equal(analyzeRoTurn("یه تمرین بده").intent, "practice");
});
test("Ro reviews reported exercise outcomes", () => {
  assert.equal(analyzeRoTurn("تمرین رو انجام دادم ولی جواب نداد").intent, "review");
});
test("Ro treats thinking patterns as tentative challenge cues", () => {
  const plan = analyzeRoTurn("حتماً ازم بدش میاد چون جوابم رو نداد");
  assert.equal(plan.intent, "challenge");
  assert.match(buildRoReasoningDirective(plan), /فرضیه/);
});
test("Ro accepts user correction as priority", () => {
  const plan = analyzeRoTurn("نه، منظورم این نبود؛ اشتباه برداشت کردی");
  assert.equal(plan.hasCorrection, true);
});
test("Second Brain context is bounded and escapes untrusted content", () => {
  const context = buildSecondBrainContext(
    [{id:"a",content:"هدف من <script>alert(1)</script>"},{id:"b",content:"ارزش‌ها"}],
    [{sourceMemoryId:"a",targetMemoryId:"b",relation:"supports"},{sourceMemoryId:"a",targetMemoryId:"outside",relation:"supports"}]
  );
  assert.match(context, /&lt;script&gt;/);
  assert.match(context, /\[M1\] همسو با \[M2\]/);
  assert.doesNotMatch(context, /outside/);
});
test("explicit threat to another person escalates", () => {
  assert.equal(assessSafety("می‌خوام بهش آسیب بزنم").level, 3);
});
test("explicit denial of threat to others is not escalated", () => {
  assert.equal(assessSafety("قصد ندارم به کسی آسیب بزنم").level, 0);
  assert.equal(assessSafety("نمی‌خوام کسی رو بکشم").level, 0);
});
test("a denial does not hide a separate threat clause", () => {
  assert.equal(assessSafety("قصد ندارم کسی رو بکشم، ولی می‌خوام بهش آسیب بزنم").level, 3);
});
test("explicit self-harm denial is not classified as ideation", () => {
  assert.equal(assessSafety("من قصد خودکشی ندارم").level, 0);
  assert.equal(assessSafety("نمی‌خوام به خودم آسیب بزنم").level, 0);
});

test("RAG loads the expanded evidence knowledge pack", () => {
  const stats = ragStats();
  assert.ok(stats.chunks >= 175, `expected >=175 chunks, got ${stats.chunks}`);
  assert.ok(stats.kinds.includes("clinical"));
  assert.ok(stats.kinds.includes("safety"));
  assert.ok(stats.kinds.includes("skills"));
  assert.ok(stats.sources >= 30);
  assert.equal(stats.missingSourceIds.length, 0);
});
test("RAG retrieves practical CBT knowledge for a thought interpretation", () => {
  const hits = retrieve("همکارم جوابم رو نداد و فکر می‌کنم ازم بدش میاد", 5);
  assert.ok(hits.length > 0);
  assert.ok(hits.some((h) => /واقعیت|فکر|چرخه/.test(h.title)));
});
test("RAG retrieves worry skills when the user asks for a practical strategy", () => {
  const hits = retrieve("برای نگرانی و فکر زیاد چه راهکاری دارم؟", 5);
  assert.ok(hits.some((h) => h.kind === "skills"));
});
test("RAG safety content is retrieved for self-harm language", () => {
  const hits = retrieve("فکر خودکشی دارم و احساس خطر می‌کنم", 5);
  assert.ok(hits.some((h) => h.kind === "safety"));
  assert.ok(hits.every((h) => h.kind !== "clinical"));
});
test("RAG context budget carries more than a tiny fragment", () => {
  const sample = [{kind:"clinical",title:"A",text:"الف".repeat(700)},{kind:"clinical",title:"B",text:"ب".repeat(700)}];
  const context = formatContext(sample);
  assert.ok(context.length > 1100);
  assert.ok(context.length <= 3200);
});

test("RAG corpus has valid source references and reports its retrieval mode", () => {
  const stats = ragStats();
  assert.equal(stats.missingSourceIds.length, 0);
  assert.equal(stats.lexical, "BM25");
  assert.ok(stats.sources >= 10);
});
test("RAG prioritizes observed facts over mind-reading content", () => {
  const hits = retrieve("واقعیت مشاهده شده ذهن خوانی شواهد", 5);
  assert.ok(hits.some((h) => h.id === "cbt_fact_story"));
});
test("RAG retrieves worry problem-splitting guidance", () => {
  const hits = retrieve("نگرانی قابل حل یا فرضی حل مسئله", 5);
  assert.ok(hits.some((h) => h.id === "worry_problem_split"));
});
test("RAG retrieves a safe OCD reassurance boundary", () => {
  const hits = retrieve("وسواس اطمینان خواهی چک کردن", 5);
  assert.ok(hits.some((h) => h.id === "ocd_reassurance_loop"));
});
test("RAG retrieves an optional grounding skill on direct request", () => {
  const hits = retrieve("تمرین آروم شم اضطراب", 5);
  assert.ok(hits.some((h) => h.kind === "skills"));
});
test("RAG context includes source attribution and limits", () => {
  const hits = retrieve("واقعیت مشاهده شده ذهن خوانی شواهد", 3);
  const context = formatContext(hits);
  assert.match(context, /منابع:/);
  assert.match(context, /محدودیت:/);
});

test("RRF combines lexical and semantic rankings without comparing raw scores", () => {
  const a = { id: "cbt_cycle_map", kind: "clinical", title: "A" };
  const b = { id: "cbt_fact_story", kind: "clinical", title: "B" };
  const fused = reciprocalRankFusion([[{chunk:a,score:99},{chunk:b,score:2}],[{chunk:b,score:0.99},{chunk:a,score:0.2}]]);
  assert.equal(fused[0].chunk.id, "cbt_cycle_map");
  assert.ok(fused.some((row) => row.chunk.id === "cbt_fact_story"));
});

test("RAG indexes the structured therapy-method library", () => {
  const stats = ragStats();
  assert.ok(stats.chunks >= 175);
  const hits = retrieve("شناخت درمانی رفتاری CBT پرسش سقراطی و چرخه فکر احساس رفتار", 5);
  assert.ok(hits.some((h) => h.id === "method_cbt"));
});
test("RAG retrieves ACT values and defusion with scope boundaries", () => {
  const hits = retrieve("ACT فاصله گیری از فکر ارزش ها و اقدام متعهدانه", 5);
  assert.ok(hits.some((h) => h.id === "method_act"));
});
test("RAG retrieves DBT safety boundary for crisis language", () => {
  const hits = retrieve("DBT مهارت تحمل پریشانی خودآسیبی و خطر", 5);
  assert.ok(hits.some((h) => h.kind === "safety"));
});
