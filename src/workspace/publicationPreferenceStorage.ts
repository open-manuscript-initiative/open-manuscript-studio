import { PUBLICATION_ARRANGEMENT_KEY, PUBLICATION_WORKSPACE_STORAGE_KEY } from '../components/publicationWorkspaceLayout';
import { NAMED_PUBLICATION_LAYOUTS_KEY } from './namedPublicationLayouts';
import type { WorkspaceStorage } from './preferences';

/** Reuse DTP's versioned serializers. The integrated workspace owns a scoped
 * copy; legacy unscoped values are read-only migration seeds. */
export function publicationPreferenceStorage(userId: string, storage?: WorkspaceStorage): WorkspaceStorage {
  const keyFor = (key: string) => 'omi.studio.publication:' + encodeURIComponent(userId) + ':' + key;
  const allowed = (key: string) => key === PUBLICATION_ARRANGEMENT_KEY || key === PUBLICATION_WORKSPACE_STORAGE_KEY || key === NAMED_PUBLICATION_LAYOUTS_KEY;
  const backend = () => storage ?? globalThis.localStorage;
  return {
    getItem(key) {
      if (!allowed(key)) return null;
      try { return backend()?.getItem(keyFor(key)) ?? (key === NAMED_PUBLICATION_LAYOUTS_KEY ? null : backend()?.getItem(key) ?? null); } catch { return null; }
    },
    setItem(key, value) {
      if (!allowed(key)) return;
      try {
        const previous = backend()?.getItem(keyFor(key));
        if (previous) {
          let parsed: { version?: number } | null = null;
          try { parsed = JSON.parse(previous); } catch { /* replace corrupt data */ }
          if (typeof parsed?.version === 'number' && parsed.version > 1) return;
        }
        backend()?.setItem(keyFor(key), value);
      } catch { /* unavailable storage cannot block editing */ }
    },
  };
}
