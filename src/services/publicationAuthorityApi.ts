import { requestStudioApi, getStudioApiBaseUrl } from './authApi';
import { verifyPublicationBaselineBytes } from '../workspace/collaborativePublicationBaselineBytes';
import { PUBLICATION_METADATA_SCHEMA } from '../workspace/collaborativePublicationSchema';
import type { PublicationRevisionAuthority } from '../workspace/collaborativePublicationRevision';

const maxBytes = 8 * 1024 * 1024;
const maxBase64 = Math.ceil(maxBytes / 3) * 4;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value;

export function decodePublicationAuthority(
  payload: unknown, documentId: string, accountId: string, now = Date.now(),
) {
  if (!record(payload) || !record(payload.authority)) return null;
  const a = payload.authority;
  if (!id(documentId, 128) || !accountId || a.manuscriptId !== documentId || a.accountId !== accountId
    || a.schema !== PUBLICATION_METADATA_SCHEMA || !id(a.revisionId, 256)
    || typeof a.baselineDigest !== 'string' || !/^[0-9a-f]{64}$/.test(a.baselineDigest)
    || typeof a.expiresAt !== 'number' || !Number.isFinite(now) || !Number.isFinite(a.expiresAt)
    || a.expiresAt <= now || !Array.isArray(a.studyRoots) || !a.studyRoots.length
    || a.studyRoots.some(root => !id(root, 256) || root.startsWith('omi:publication-'))
    || new Set(a.studyRoots).size !== a.studyRoots.length
    || typeof payload.baselineBase64 !== 'string' || !payload.baselineBase64.length
    || payload.baselineBase64.length > maxBase64) return null;
  try {
    const binary = atob(payload.baselineBase64);
    if (!binary.length || binary.length > maxBytes || btoa(binary) !== payload.baselineBase64) return null;
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const authority: PublicationRevisionAuthority = {
      manuscriptId: documentId, accountId, schema: PUBLICATION_METADATA_SCHEMA,
      revisionId: a.revisionId, baselineDigest: a.baselineDigest,
      studyRoots: [...a.studyRoots], expiresAt: a.expiresAt,
    };
    if (!verifyPublicationBaselineBytes(bytes, authority)) return null;
    return {
      readAuthority: () => structuredClone(authority),
      readBytes: () => new Uint8Array(bytes),
    };
  } catch { return null; }
}

/** No automatic retry or local fallback. The owner supplies a current-session
 * predicate, checked before and after the network request and verification. */
export async function fetchPublicationAuthority(
  documentId: string, accountId: string, isCurrent: () => boolean, signal?: AbortSignal,
) {
  const origin = getStudioApiBaseUrl();
  const current = () => !signal?.aborted && isCurrent() && origin === getStudioApiBaseUrl();
  if (!id(documentId, 128) || !accountId || !current()) return null;
  const payload = await requestStudioApi<unknown>(
    '/api/v1/collaboration/documents/' + encodeURIComponent(documentId) + '/publication-authority',
    { method: 'GET', cache: 'no-store', signal },
  );
  if (!current()) return null;
  const loaded = decodePublicationAuthority(payload, documentId, accountId);
  if (!loaded || !current() || loaded.readAuthority().expiresAt <= Date.now()) return null;
  return loaded;
}
