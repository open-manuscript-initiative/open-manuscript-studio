import { randomUUID } from 'node:crypto';
import type { ReadCubeMode } from '../../contracts/readCubeContract.js';

// Volatile, fail-closed authorization for one personal metadata pull (no document scope).
// Production currently uses one API process; restart or a different process invalidates grants.
interface Scope {
  userId: string;
  binding: string;
  connectionVersion: string;
  mode: ReadCubeMode;
}
const ttl = 60_000;
const maxPending = 1000;
const pending = new Map<string, Scope & { expiresAt: number }>();

export function issueReadCubeGrant(scope: Scope, now = Date.now()) {
  for (const [id, grant] of pending) {
    if (grant.expiresAt <= now || grant.userId === scope.userId) pending.delete(id);
  }
  if (pending.size >= maxPending) return null;
  const grant = randomUUID();
  const expiresAt = now + ttl;
  pending.set(grant, { ...scope, expiresAt });
  return { grant, expiresAt: new Date(expiresAt).toISOString() };
}

export function consumeReadCubeGrant(id: string, scope: Scope, now = Date.now()): boolean {
  const grant = pending.get(id);
  if (!grant || grant.userId !== scope.userId) return false;
  pending.delete(id);
  return grant.expiresAt > now && grant.binding === scope.binding &&
    grant.connectionVersion === scope.connectionVersion && grant.mode === scope.mode;
}
