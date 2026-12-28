export const PURPOSES = Object.freeze(["quality_analysis", "model_training", "research"]);

export function validateConsentInput(input) {
  if (!input || !PURPOSES.includes(input.purpose)) throw new TypeError("invalid_consent_purpose");
  if (typeof input.granted !== "boolean") throw new TypeError("consent_granted_must_be_boolean");
  if (!String(input.policyVersion || "").trim()) throw new TypeError("policy_version_required");
  if (!String(input.userRefHash || "").trim() || !String(input.tenantId || "").trim()) {
    throw new TypeError("consent_subject_and_tenant_required");
  }
  return {
    tenantId: String(input.tenantId),
    userRefHash: String(input.userRefHash),
    purpose: input.purpose,
    granted: input.granted,
    policyVersion: String(input.policyVersion),
  };
}

export function hasActiveConsent(records, purpose) {
  if (!PURPOSES.includes(purpose)) return false;
  const latest = [...(records || [])]
    .filter((r) => r.purpose === purpose)
    .sort((a, b) => new Date(b.recorded_at || b.recordedAt || 0) - new Date(a.recorded_at || a.recordedAt || 0))[0];
  return Boolean(latest?.granted) && !latest?.revoked_at && !latest?.revokedAt;
}

export async function requireConsent(repository, subject, purpose) {
  const records = await repository.listConsent(subject);
  if (!hasActiveConsent(records, purpose)) {
    const error = new Error("explicit_purpose_consent_required");
    error.code = "RCLS_CONSENT_REQUIRED";
    throw error;
  }
  return true;
}
