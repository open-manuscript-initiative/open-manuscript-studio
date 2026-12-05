import { useEffect, useState } from 'react';
import { getCollaborationAccess, isCollaborationEnabled } from '../services/collaborationApi';
import { canOpenLocalPublicationWorkspace } from './publicationWorkspaceGate';

/** Scope asynchronous results to the active account/tab/manuscript.
 * Membership change invalidates the previous result immediately. */
export function usePublicationWorkspaceGate(scopeKey: string | null, manuscriptId: string): boolean {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; revision: number; allowed: boolean } | null>(null);
  useEffect(() => {
    const invalidate = () => setRevision(value => value + 1);
    window.addEventListener('omi:collaboration-access-changed', invalidate);
    return () => window.removeEventListener('omi:collaboration-access-changed', invalidate);
  }, []);
  useEffect(() => {
    if (!scopeKey) { setResult(null); return; }
    let cancelled = false;
    void canOpenLocalPublicationWorkspace(manuscriptId, {
      enabled: isCollaborationEnabled, access: getCollaborationAccess,
    }).then(allowed => {
      if (!cancelled) setResult({ key: scopeKey, revision, allowed });
    });
    return () => { cancelled = true; };
  }, [scopeKey, manuscriptId, revision]);
  return Boolean(scopeKey && result?.key === scopeKey && result.revision === revision && result.allowed);
}
