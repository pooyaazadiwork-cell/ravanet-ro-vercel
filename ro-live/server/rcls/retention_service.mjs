export function createRetentionService(repository) {
  return {
    purgeExpired: ({ tenantId }) => repository.purgeExpired(tenantId),
  };
}
