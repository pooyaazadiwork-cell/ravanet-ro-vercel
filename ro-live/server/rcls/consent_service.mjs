import { validateConsentInput } from "./consent.mjs";
import { hashUserReference } from "./identity.mjs";

export function createConsentService(repository,{ identitySecret = process.env.RCLS_IDENTITY_HMAC_KEY } = {}) {
  return {
    async record({ tenantId,authenticatedSubjectId,purpose,granted,policyVersion }) {
      const userRefHash = hashUserReference({ tenantId,subjectId:authenticatedSubjectId,secret:identitySecret });
      const input = validateConsentInput({ tenantId,userRefHash,purpose,granted,policyVersion });
      return repository.recordConsent(input);
    },
    async status({ tenantId,authenticatedSubjectId }) {
      const userRefHash = hashUserReference({ tenantId,subjectId:authenticatedSubjectId,secret:identitySecret });
      const records = await repository.listConsent({ tenantId,userRefHash });
      return records;
    },
  };
}
