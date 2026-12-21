# Ravanet Release Checklist

## Code and CI
- [ ] Review and merge the stacked draft PRs in dependency order only after approval.
- [ ] Run PostgreSQL migration/RLS smoke against the complete migration chain 0001–0007 on PostgreSQL 16.
- [ ] Run Ro quality gates on the final merged SHA.
- [ ] Configure `RO_PREVIEW_URL` and run live Preview integration tests against the current LLM deployment.
- [ ] Test identity assertion expiry, replay/idempotency, rate limiting and cross-user RLS isolation.

## Web/app integration
- [ ] Connect the actual web/app repository and implement the server-side identity adapter.
- [ ] Implement consent UI and verify policy version capture/revocation.
- [ ] Integrate memory, growth, journey and Second Brain screens.
- [ ] Implement voice capture/STT/TTS using the existing chat pipeline, with no raw-audio retention by default.
- [ ] Test export, correction and deletion.

## Liara database
- [ ] User provisions a dedicated PostgreSQL 16 database in Liara.
- [ ] Create a migration owner connection and separate least-privilege runtime role.
- [ ] Set server-only `DATABASE_URL`, `DATABASE_RUNTIME_URL`, TLS settings and pool limits.
- [ ] Generate and set AES-256 keyring and independent HMAC secret in server secret manager.
- [ ] Apply migrations 0001–0007 and runtime grants in a non-production environment.
- [ ] Verify RLS, encryption/decryption, consent revocation and deletion behavior.
- [ ] Never send connection strings or secrets in chat or commit them to Git.

## Safety and governance
- [ ] Clinical/legal review of crisis, minors, abuse, psychosis, dependency and medication wording.
- [ ] Independent Persian safety red-team and false-negative review.
- [ ] Define retention periods, incident response owner and backup deletion window.
- [ ] Do not claim clinical validation or 24/7 monitoring without evidence.

## Production gate
- [ ] Preview end-to-end tests pass with real authenticated test accounts and non-sensitive test data.
- [ ] Database backup/restore and rollback plan tested.
- [ ] Explicit owner approval for Production connection/deployment.
- [ ] Only then enable the new authenticated product surfaces.
