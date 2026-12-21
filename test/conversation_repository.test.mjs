import test from "node:test";
import assert from "node:assert/strict";
import {
  signIdentityAssertion, verifyIdentityAssertion
} from "../ro-live/server/identity_assertion.mjs";
import {
  buildPersistedModelMessages
} from "../ro-live/server/db/conversation_repository.mjs";

const secretEnv = { RO_INTERNAL_AUTH_SECRET: "test-secret-material-at-least-32-bytes-long" };
const now = 1_800_000_000_000;
const identity = {
  provider: "supabase", subject: "user-subject-123", channel: "web",
  requestId: "123e4567-e89b-42d3-a456-426614174000",
  conversationId: "123e4567-e89b-42d3-a456-426614174001"
};

test("trusted channel identity assertion signs and verifies without trusting request body", () => {
  const signed = signIdentityAssertion(identity, secretEnv, now);
  const req = { headers: { "x-ro-identity": signed.assertion, "x-ro-signature": signed.signature } };
  const verified = verifyIdentityAssertion(req, secretEnv, now);
  assert.equal(verified.provider, "supabase");
  assert.equal(verified.subject, "user-subject-123");
  assert.equal(verified.channel, "web");
  assert.equal(verified.conversationId, identity.conversationId);
});

test("identity assertion rejects modified payload and expired signatures", () => {
  const signed = signIdentityAssertion(identity, secretEnv, now);
  const req = { headers: { "x-ro-identity": signed.assertion, "x-ro-signature": "0".repeat(64) } };
  assert.throws(() => verifyIdentityAssertion(req, secretEnv, now), /invalid_identity_signature/);
  const expired = signIdentityAssertion(identity, secretEnv, now - 600_000);
  const expiredReq = { headers: { "x-ro-identity": expired.assertion, "x-ro-signature": expired.signature } };
  assert.throws(() => verifyIdentityAssertion(expiredReq, secretEnv, now), /identity_assertion_expired/);
});

test("model context labels observations as uncertain and keeps only allowed roles", () => {
  const messages = buildPersistedModelMessages({
    systemPrompt: "system",
    memories: [
      { kind: "user_reported_fact", provenance: "user_reported", content: "گزارش کاربر", userConfirmed: true },
      { kind: "ai_observation", provenance: "ai_observation", content: "برداشت", userConfirmed: true }
    ],
    history: [
      { role: "user", content: "قبلی" },
      { role: "system", content: "نباید وارد تاریخچه شود" },
      { role: "assistant", content: "پاسخ قبلی" }
    ],
    userText: "پیام جدید"
  });
  assert.match(messages[1].content, /گزارش یا تأیید مستقیم کاربر/);
  assert.match(messages[1].content, /برداشت احتمالی هوش مصنوعی که کاربر تأیید کرده است/);
  assert.equal(messages.filter(x => x.role === "system").length, 2);
  assert.equal(messages.at(-1).content, "پیام جدید");
  assert.equal(messages.some(x => x.content.includes("نباید وارد تاریخچه شود")), false);
});
