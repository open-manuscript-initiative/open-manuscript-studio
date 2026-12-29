/** The API server and the immutable account ID identify a workspace. The
 * historical unowned database must never be assigned to the next login. */
export interface SessionOwner { server: string; userId: string }

export function sessionStorageNames(owner: SessionOwner) {
  if (!owner.server || !owner.userId) throw new Error('Missing document session owner');
  const scope = encodeURIComponent(owner.server) + ':' + encodeURIComponent(owner.userId);
  return {
    database: 'omi-studio-session:' + scope,
    closed: 'omi:document-closed:' + scope,
    assets: 'open-manuscript-studio-assets:' + scope,
  };
}

let workspaceGeneration = 0;

/** Reject a late picker, parser or import even after an A → B → A switch. */
export function captureDocumentScope(): () => void {
  const started = workspaceGeneration;
  return () => {
    if (started !== workspaceGeneration) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
  };
}

export function invalidateDocumentScope(): void { workspaceGeneration++; }
