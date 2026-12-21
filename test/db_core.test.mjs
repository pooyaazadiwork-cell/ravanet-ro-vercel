import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { encryptSensitiveText, decryptSensitiveText } from "../db/crypto.mjs";

const migration = await readFile(new URL("../db/migrations/0001_core.sql", import.meta.url), "utf8");
const migration2 = await readFile(new URL("../db/migrations/0002_shared_identity_and_turns.sql", import.meta.url), "utf8");
const migration3 = await readFile(new URL("../db/migrations/0003_identity_link_tokens.sql", import.meta.url), "utf8");
const migration4 = await readFile(new URL("../db/migrations/0004_memory_governance.sql", import.meta.url), "utf8");
const migration5 = await readFile(new URL("../db/migrations/0005_growth_engine.sql", import.meta.url), "utf8");
const docs = await readFile(new URL("../db/README.md", import.meta.url), "utf8");

test("core schema contains required product domains", () => {
  for (const table of ["users","user_profiles","consent_records","conversations","messages","memory_items","growth_entries","safety_events","therapist_profiles","handoff_requests","audit_events"]) {
    assert.match(migration, new RegExp(`CREATE TABLE ro\\\\.${table}\\\\b`), `missing ${table}`);
  }
});

test("sensitive content is represented as ciphertext", () => {
  for (const field of ["body_ciphertext","content_ciphertext","payload_ciphertext","encrypted_context","user_note_ciphertext"]) {
    assert.ok(migration.includes(field), `missing encrypted field ${field}`);
  }
  assert.doesNotMatch(migration, /body_text\\s+TEXT|message_text\\s+TEXT/i);
});

test("private user tables enable and force row-level security", () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /ro\\.current_user_id\\(\\)/);
});

test("memory distinguishes user facts, AI observations and professional information", () => {
  for (const kind of ["user_reported_fact","ai_observation","professional_information"]) assert.ok(migration.includes(kind));
});

test("schema documentation blocks unauthenticated persistence and requires consent", () => {
  assert.match(docs, /trusted authentication provider/i);
  assert.match(docs, /current affirmative/i);
  assert.match(docs, /No passwords/i);
});

test("AES-256-GCM encryption round-trips and rejects tampering", () => {
  const keyring = new Map([["test-v1", Buffer.alloc(32, 7)]]);
  const config = { keyring, activeVersion: "test-v1" };
  const encrypted = encryptSensitiveText("یادداشت خصوصی روانت", config);
  assert.equal(encrypted.keyVersion, "test-v1");
  assert.equal(decryptSensitiveText(encrypted.ciphertext, encrypted.keyVersion, config), "یادداشت خصوصی روانت");
  const tampered = Buffer.from(encrypted.ciphertext);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decryptSensitiveText(tampered, encrypted.keyVersion, config));
});

test("cross-channel identity mapping and turn idempotency are part of v2 schema", () => {
  assert.ok(migration2.includes("CREATE TABLE ro.user_identities"));
  assert.ok(migration2.includes("UNIQUE(provider, subject)"));
  assert.ok(migration2.includes("CREATE TABLE ro.conversation_turns"));
  assert.ok(migration2.includes("UNIQUE(user_id, request_id)"));
  assert.ok(migration2.includes("link_verified_identity"));
  assert.ok(migration2.includes("DO NOTHING"));
});

test("conversation context query is bounded and memory consent gated", async () => {
  const repository = await readFile(new URL("../ro-live/server/db/conversation_repository.mjs", import.meta.url), "utf8");
  assert.ok(repository.includes("getCurrentConsents(db, [\"conversation_storage\",\"memory_storage\",\"personalization\"])"));
  assert.ok(repository.includes("canRetrieveMemories(consents)"));
  assert.ok(repository.includes("ORDER BY created_at DESC LIMIT $2"));
  assert.ok(repository.includes("ORDER BY user_confirmed DESC, updated_at DESC LIMIT $4"));
  assert.ok(repository.includes("review_status='confirmed' AND sensitivity='normal'"));
  assert.ok(repository.includes("withIdentityTransaction"));
});

test("account linking uses expiring single-use hashed tokens", () => {
  assert.ok(migration3.includes("CREATE TABLE ro.identity_link_tokens"));
  assert.ok(migration3.includes("token_hash BYTEA NOT NULL UNIQUE"));
  assert.ok(migration3.includes("expires_at > now()"));
  assert.ok(migration3.includes("consumed_at IS NULL"));
  assert.ok(migration3.includes("consume_identity_link_token"));
  assert.ok(migration3.includes("identity_already_linked"));
});

test("memory governance requires provenance and explicit review before retrieval", () => {
  assert.match(migration4, /ADD COLUMN provenance TEXT/);
  assert.match(migration4, /ADD COLUMN review_status TEXT/);
  assert.match(migration4, /ADD COLUMN sensitivity TEXT/);
  assert.match(migration4, /review_status='pending'/);
  assert.match(migration4, /memory_confirmed_retrieval_idx/);
});

test("growth engine is private, encrypted and requires a dedicated consent purpose", () => {
  assert.match(migration5, /growth_tracking/);
  assert.ok(migration5.includes("CREATE TABLE ro.growth_goals"));
  assert.ok(migration5.includes("CREATE TABLE ro.growth_checkins"));
  assert.match(migration5, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration5, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration5, /title_ciphertext BYTEA/);
  assert.match(migration5, /note_ciphertext BYTEA/);
});
