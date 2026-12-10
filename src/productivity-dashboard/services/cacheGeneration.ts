let globalGeneration = 0;
const organizationGenerations = new Map<string, number>();

export function captureCacheGeneration(orgId: string): () => boolean {
  const capturedGlobal = globalGeneration;
  const capturedOrganization = organizationGenerations.get(orgId) ?? 0;
  return () => capturedGlobal === globalGeneration &&
    capturedOrganization === (organizationGenerations.get(orgId) ?? 0);
}

export function invalidateCacheWrites(orgId?: string): void {
  if (orgId === undefined) {
    globalGeneration += 1;
    organizationGenerations.clear();
  } else {
    organizationGenerations.set(orgId, (organizationGenerations.get(orgId) ?? 0) + 1);
  }
}
