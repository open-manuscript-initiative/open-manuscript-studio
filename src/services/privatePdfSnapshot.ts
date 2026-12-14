import { nativeServerRevision } from '../platform/nativeServerSelection';
import { PERSONAL_INSPECTION_ORIGINS } from './personalPdfProtocol';
import { studioApiFetch } from '../platform/studioApiTransport';
import { useAuthStore } from '../store/authStore';
import { publicationProvenanceBudget, utf8ByteLength } from './publicationProvenanceBudget';
import { RemotePdfError } from './remotePdfJob';
import { captureServerComputeIdentity } from './serverComputePolicy';
import { getStudioApiBaseUrl, isNativeStudioRuntime, normalizeNativeStudioServerOrigin } from './studioServer';
import { readBoundedJsonBody, validationSha256 } from './validationResponse';

type Approval = {
  userId: string; origin: string; region: string; job: string; input: string; proof: string; approved: true;
};

// Only institutional exports can send a commitment. The personal policy
// check is always an empty GET, even at submission time.
export async function pdfAccess(signal: AbortSignal, request: { kind: 'personal' } | { kind: 'institutional'; approval?: Approval }) {
  const personal = request.kind === 'personal';
  const path = personal ? '/api/v1/publication/personal-pdf' : '/api/v1/publication/institutional-pdf';
  const approval = personal ? undefined : request.approval;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  try {
    const response = await studioApiFetch(path, {
      method: approval ? 'POST' : 'GET', signal: bounded, cache: 'no-store', redirect: 'error', referrerPolicy: 'origin',
      ...(approval && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(approval) }),
    });
    if (response.status !== 200 || response.redirected) {
      void response.body?.cancel().catch(() => {});
      throw new RemotePdfError(response.status === 401 || response.status === 403 ? 'authorization' : 'unavailable');
    }
    const value = await readBoundedJsonBody(response, 1024, bounded);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RemotePdfError('authorization');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RemotePdfError) throw error;
    throw new RemotePdfError(signal.aborted ? 'cancelled' : bounded.aborted ? 'timeout' : 'unavailable');
  }
}

export type PdfApproval = { approved: boolean; origin: string; input: string; environmentDigest?: string };

export function nativePdfCaller() {
  const location = globalThis.location;
  const caller = location && location.protocol + '//' + location.host;
  return isNativeStudioRuntime() && globalThis.isSecureContext && PERSONAL_INSPECTION_ORIGINS.includes(caller)
    ? caller : undefined;
}

export function privatePdfContext(signal: AbortSignal, assertDocument: () => void, nativeCaller?: string) {
  const revision = nativeServerRevision();
  const api = getStudioApiBaseUrl();
  const identity = captureServerComputeIdentity();
  const userId = useAuthStore.getState().session?.userId;
  const valid = nativeCaller
    ? nativeCaller === nativePdfCaller() && api.startsWith('https://') && normalizeNativeStudioServerOrigin(api) === api
    : !isNativeStudioRuntime() && (!api || api.startsWith('https://') || api === globalThis.location?.origin);
  if (!userId || !globalThis.isSecureContext || !valid) {
    throw new RemotePdfError('authorization');
  }
  const current = () => {
    signal.throwIfAborted();
    const changed = nativeCaller ? nativeCaller !== nativePdfCaller() || revision !== nativeServerRevision() : isNativeStudioRuntime();
    if (!identity() || api !== getStudioApiBaseUrl() || changed) throw new RemotePdfError('consent');
    assertDocument();
  };
  current();
  return { userId, current };
}

export async function privatePdfSnapshot(html: string, fileName: string, limit: number, signal: AbortSignal, assertDocument: () => void, nativeCaller?: string) {
  const { userId, current } = privatePdfContext(signal, assertDocument, nativeCaller);
  if (!html || html.length > limit) throw new RemotePdfError('capability');
  const serialize = () => JSON.stringify({ html, fileName });
  const reservation = publicationProvenanceBudget.acquire();
  let bytes: number, input: string;
  try {
    const body = serialize();
    bytes = utf8ByteLength(body);
    if (bytes > limit) throw new RemotePdfError('capability');
    reservation.reserve(bytes);
    input = await validationSha256(new TextEncoder().encode(body));
  } finally { reservation.release(); }
  current();
  function review(origin: string, environmentDigest?: string) {
    current();
    const expiresAt = Date.now() + 120_000;
    let used = false;
    function fresh() {
      current();
      if (Date.now() >= expiresAt) throw new RemotePdfError('consent');
    }
    function reviewCopy() {
      if (used) throw new RemotePdfError('consent');
      fresh();
      return new Blob([serialize()], { type: 'application/json' });
    }
    function consume(consent: PdfApproval) {
      if (used || consent.approved !== true || consent.origin !== origin || consent.input !== input ||
          consent.environmentDigest !== environmentDigest) {
        throw new RemotePdfError('consent');
      }
      used = true;
      fresh();
    }
    return { expiresAt, fresh, reviewCopy, consume };
  }
  return { bytes, input, userId, current, review };
}
