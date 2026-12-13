import { studioApiFetch } from '../platform/studioApiTransport';
import { useAuthStore } from '../store/authStore';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_INPUT_BYTES, INSTITUTIONAL_PROTOCOL,
  institutionalCapabilities, validInstitutionalRegion,
} from './institutionalPdfProtocol';
import { publicationProvenanceBudget, utf8ByteLength } from './publicationProvenanceBudget';
import {
  checkPdfCapabilities, providerOrigin, RemotePdfError, renderRemotePdf, type RemotePdfProgress,
} from './remotePdfJob';
import { captureServerComputeIdentity } from './serverComputePolicy';
import { getStudioApiBaseUrl, isNativeStudioRuntime } from './studioServer';
import { readBoundedJsonBody, validationSha256 } from './validationResponse';

const path = '/api/v1/publication/institutional-pdf';
type Approval = {
  userId: string; origin: string; region: string; job: string; input: string; proof: string; approved: true;
};

// This endpoint only returns an institution's policy or countersigns one job.
// The random token secret, provider responses and document stay off this path.
async function coordinate(signal: AbortSignal, approval?: Approval) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  try {
    const response = await studioApiFetch(path, {
      method: approval ? 'POST' : 'GET', signal: bounded, redirect: 'error', referrerPolicy: 'origin',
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

function serializeSnapshot(html: string) {
  return JSON.stringify({ html, fileName: INSTITUTIONAL_FILE });
}

async function snapshot(html: string) {
  if (!html || html.length > INSTITUTIONAL_INPUT_BYTES) throw new RemotePdfError('capability');
  const reservation = publicationProvenanceBudget.acquire();
  try {
    const body = serializeSnapshot(html);
    const bytes = utf8ByteLength(body);
    if (bytes > INSTITUTIONAL_INPUT_BYTES) throw new RemotePdfError('capability');
    reservation.reserve(bytes);
    return { bytes, input: await validationSha256(new TextEncoder().encode(body)) };
  } finally { reservation.release(); }
}

export type InstitutionalPdfSession = Awaited<ReturnType<typeof prepareInstitutionalPdf>>;

/** One immutable snapshot, one explicit opt-in, one attempt. Discovery does
 * not send the digest. The client never accepts a user-supplied destination. */
export async function prepareInstitutionalPdf(html: string, signal: AbortSignal, assertDocument: () => void) {
  const api = getStudioApiBaseUrl();
  const identity = captureServerComputeIdentity();
  const userId = useAuthStore.getState().session?.userId;
  if (!userId || isNativeStudioRuntime() || !globalThis.isSecureContext ||
      (api && !api.startsWith('https://') && api !== globalThis.location?.origin)) {
    throw new RemotePdfError('authorization');
  }
  const current = () => {
    signal.throwIfAborted();
    if (!identity() || api !== getStudioApiBaseUrl() || isNativeStudioRuntime()) throw new RemotePdfError('consent');
    assertDocument();
  };
  current();
  const { bytes, input } = await snapshot(html);
  current();
  const policy = await coordinate(signal);
  current();
  const { origin, region } = policy;
  if (Object.keys(policy).length !== 4 || policy.protocol !== INSTITUTIONAL_PROTOCOL || policy.userId !== userId ||
      typeof origin !== 'string' || providerOrigin(origin) !== origin || !validInstitutionalRegion(region)) {
    throw new RemotePdfError('authorization');
  }
  const capabilities = institutionalCapabilities(region);
  await checkPdfCapabilities(origin, capabilities, signal);
  current();

  const expiresAt = Date.now() + 120_000;
  let used = false;
  function fresh() {
    current();
    if (Date.now() >= expiresAt) throw new RemotePdfError('consent');
  }
  return Object.freeze({
    origin, capabilities, input, bytes, expiresAt,
    reviewCopy() {
      if (used) throw new RemotePdfError('consent');
      fresh();
      return new Blob([serializeSnapshot(html)], { type: 'application/json' });
    },
    async run(consent: { approved: boolean; origin: string; input: string }, onProgress: (state: RemotePdfProgress) => void) {
      if (used || consent.approved !== true || consent.origin !== origin || consent.input !== input) {
        throw new RemotePdfError('consent');
      }
      used = true;
      fresh();
      return renderRemotePdf({
        kind: 'institutional', html, region, approvedInput: input, expiresAt,
        async authorize({ job }, active) {
          const nonce = crypto.getRandomValues(new Uint8Array(32));
          const proof = await validationSha256(nonce);
          fresh();
          const response = await coordinate(active, { userId, origin, region, job, input, proof, approved: true });
          fresh();
          const { permit } = response;
          if (Object.keys(response).length !== 1 || typeof permit !== 'string' ||
              !/^[1-9]\d{9}\.[A-Za-z0-9_-]{86}$/.test(permit)) throw new RemotePdfError('authorization');
          const age = Math.floor(Date.now() / 1000) - Number(permit.split('.')[0]);
          if (age < -5 || age >= 30) throw new RemotePdfError('authorization');
          return 'omipdf2_' + permit + '.' + Array.from(nonce, byte => byte.toString(16).padStart(2, '0')).join('');
        },
      }, origin, { signal, onProgress }, current);
    },
  });
}
