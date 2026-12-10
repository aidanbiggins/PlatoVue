export type ReconcileStatus = 'checking' | 'error' | null;

const statuses = new Map<string, ReconcileStatus>();
const listeners = new Set<() => void>();

export function getReconcileStatus(orgId: string | null | undefined): ReconcileStatus {
  return orgId ? statuses.get(orgId) ?? null : null;
}

export function setReconcileStatus(orgId: string, status: ReconcileStatus): void {
  if (status === null) statuses.delete(orgId); else statuses.set(orgId, status);
  listeners.forEach(listener => listener());
}

export function subscribeReconcileStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
