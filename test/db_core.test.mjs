import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { encryptSensitiveText, decryptSensitiveText } from "../db/crypto.mjs";
import * as repository from "../db/repository.mjs";

const migration = await readFile(new URL("../db/migrations/0001_core.sql", import.meta.url), "utf8");
const docs = await readFile(new URL("../db/README.md", import.meta.url), "utf8");

test("core schema contains required product domains", () => {
  for (const table of ["users","user_profiles","consent_records","conversations","messages","memory_items","growth_entries","safety_events","therapist_profiles","handoff_requests","audit_events"]) {
    assert.match(migration, new RegExp(`CREATE TABLE ro\.${table}\\b`), `missing ${table}`);
  }
});

test("sensitive content is represented as ciphertext", () => {
  for (const field of ["body_ciphertext","content_ciphertext","payload_ciphertext","encrypted_context","user_note_ciphertext"]) {
    assert.ok(migration.includes(field), `missing encrypted field ${field}`);
  }
  assert.doesNotMatch(migration, /body_text\s+TEXT|message_text\s+TEXT/i);
});

test("private user tables enable and force row-level security", () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /ro\.current_user_id\(\)/);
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

test("database repository exports only the expected persistence operations", () => {
  for (const name of ["resolveVerifiedIdentity","createConversation","appendMessage","addMemoryItem","listActiveMemoryItems"]) {
    assert.equal(typeof repository[name], "function");
  }
});
