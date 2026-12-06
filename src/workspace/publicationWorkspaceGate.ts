export function isExplicitNonMembership(error: unknown): boolean {
  return Boolean(error && typeof error === 'object'
    && 'status' in error && error.status === 403
    && 'code' in error && error.code === 'FORBIDDEN');
}

/** Transitional UI gate: do not introduce a new paginated text owner for
 * an active collaborative membership. Existing document authorization and
 * server-side API checks are unchanged. Non-membership is not access to a
 * remote document; the caller already has an open local working manuscript. */
export interface PublicationCollaborationProbe {
  enabled: () => Promise<boolean>;
  access: (manuscriptId: string) => Promise<{ members: readonly unknown[] }>;
}
export async function canOpenLocalPublicationWorkspace(manuscriptId: string, probe: PublicationCollaborationProbe): Promise<boolean> {
  try {
    const enabled = await probe.enabled();
    if (enabled === false) return true;
    if (enabled !== true) return false;
    try {
      const access = await probe.access(manuscriptId);
      return Array.isArray(access.members) && access.members.length === 0;
    } catch (error) {
      // The existing /access route explicitly returns this pair when the
      // principal has no active membership, including ordinary local files.
      // Other HTTP/network/protocol errors are not evidence of non-membership.
      return isExplicitNonMembership(error);
    }
  } catch {
    return false;
  }
}
