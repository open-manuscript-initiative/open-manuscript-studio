import { subscribeNativeServerSelection } from '../platform/nativeServerSelection';
import { useAuthStore } from '../store/authStore';
import { captureServerComputeIdentity } from './serverComputePolicy';
import { getStudioApiBaseUrl, isNativeStudioRuntime, normalizeNativeStudioServerOrigin } from './studioServer';
import {
  PERSONAL_FILE, PERSONAL_INSPECTION_ORIGINS, PERSONAL_PROTOCOL, PERSONAL_SECRET, personalCapabilities, personalProofMessage,
  type PersonalPdfCapabilities, type PersonalPdfTerms,
} from './personalPdfProtocol';
import { pdfAccess, privatePdfContext, privatePdfSnapshot, type PdfApproval } from './privatePdfSnapshot';
import {
  checkPdfCapabilities, discoverPersonalPdf, PdfEnvironmentError, providerOrigin, readPdfEnvironment,
  RemotePdfError, renderRemotePdf, type RemotePdfProgress,
} from './remotePdfJob';

export const defaultPersonalPdfSettings = Object.freeze({
  origin: '', region: '', price: '0', inputLimit: '16', outputLimit: '32', retention: '300', runtime: '120',
});
export type PersonalPdfSettings = Record<keyof typeof defaultPersonalPdfSettings, string>;
export type PersonalPdfSession = Awaited<ReturnType<typeof preparePersonalPdf>>;

// Only the fully validated, fixed-schema offer may be shown on refusal.
// Provider error bodies and arbitrary strings never reach the panel.
export class PersonalPdfLimitError extends RemotePdfError {
  readonly offer: PersonalPdfCapabilities;
  readonly bytes?: number;
  constructor(offer: PersonalPdfCapabilities, bytes?: number) {
    super('capability');
    this.offer = offer;
    this.bytes = bytes;
  }
}

function integer(value: string) {
  if (!/^[1-9]\d{0,2}$/.test(value)) throw new RemotePdfError('capability');
  return Number(value);
}

// Parse decimal EUR as integer cents before converting to the wire unit.
// Rounding a floating-point amount could silently increase a user's limit.
function limits(settings: PersonalPdfSettings): PersonalPdfTerms {
  const match = /^(0|[1-9]\d{0,2})(?:[.,](\d{1,2}))?$/.exec(settings.price);
  if (!match) throw new RemotePdfError('capability');
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  try {
    return personalCapabilities({
      region: settings.region, costMicros: cents * 10_000,
      maxInputBytes: integer(settings.inputLimit) * 1024 * 1024,
      maxOutputBytes: integer(settings.outputLimit) * 1024 * 1024,
      retentionSeconds: integer(settings.retention), maxRenderSeconds: integer(settings.runtime),
    });
  } catch { throw new RemotePdfError('capability'); }
}

async function checkAccount(userId: string, signal: AbortSignal) {
  const policy = await pdfAccess(signal, { kind: 'personal' });
  if (Object.keys(policy).length !== 3 || policy.protocol !== PERSONAL_PROTOCOL ||
      policy.mode !== 'personal' || policy.userId !== userId) throw new RemotePdfError('authorization');
}

function decodeHex(value: string) {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(2 * i, 2 * i + 2), 16);
  return bytes;
}

async function importKey(secret: string) {
  if (!PERSONAL_SECRET.test(secret)) throw new RemotePdfError('authorization');
  const bytes = decodeHex(secret.slice('omipdf3_'.length));
  try {
    return await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  } finally { bytes.fill(0); }
}

async function inspectOffer(origin: string, budget: PersonalPdfTerms, signal: AbortSignal,
    userId: string, current: () => void, bytes?: number) {
  await checkAccount(userId, signal);
  current();
  const { profile: capabilities, digest } = await discoverPersonalPdf(origin, signal);
  current();
  if (capabilities.region !== budget.region || capabilities.costMicros > budget.costMicros ||
      (bytes !== undefined && bytes > capabilities.maxInputBytes) || capabilities.maxOutputBytes > budget.maxOutputBytes ||
      capabilities.retentionSeconds > budget.retentionSeconds || capabilities.maxRenderSeconds > budget.maxRenderSeconds) {
    throw new PersonalPdfLimitError(capabilities, bytes);
  }
  const environment = await readPdfEnvironment(origin, capabilities, digest, signal);
  current();
  return Object.freeze({ origin, capabilities, environment, digest });
}

// Informational only. No snapshot, input digest, approval or job handle.
export async function inspectPersonalPdf(settings: PersonalPdfSettings, signal: AbortSignal) {
  const origin = providerOrigin(settings.origin);
  const budget = limits(settings);
  const { userId, current } = privatePdfContext(signal, () => {});
  return inspectOffer(origin, budget, signal, userId, current);
}

// Deliberately separate from privatePdfContext: native jobs remain disabled.
export async function inspectNativePersonalPdf(settings: PersonalPdfSettings, signal: AbortSignal) {
  const api = getStudioApiBaseUrl();
  const userId = useAuthStore.getState().session?.userId;
  const caller = globalThis.location;
  const callerOrigin = caller && caller.protocol + '//' + caller.host;
  if (!isNativeStudioRuntime() || !globalThis.isSecureContext || !userId ||
      !PERSONAL_INSPECTION_ORIGINS.includes(callerOrigin) ||
      !api.startsWith('https://') || normalizeNativeStudioServerOrigin(api) !== api) {
    throw new RemotePdfError('authorization');
  }
  const origin = providerOrigin(settings.origin);
  const budget = limits(settings);
  const identity = captureServerComputeIdentity();
  const changed = new AbortController();
  const active = AbortSignal.any([signal, changed.signal]);
  const unsubscribe = subscribeNativeServerSelection(() => changed.abort());
  const current = () => {
    active.throwIfAborted();
    if (!identity() || api !== getStudioApiBaseUrl() || !isNativeStudioRuntime()) throw new RemotePdfError('consent');
  };
  try {
    current();
    return await inspectOffer(origin, budget, active, userId, current);
  } finally { unsubscribe(); }
}

export type PersonalPdfOffer = Awaited<ReturnType<typeof inspectPersonalPdf>>;

export async function preparePersonalPdf(html: string, settings: PersonalPdfSettings, signal: AbortSignal, assertDocument: () => void) {
  const origin = providerOrigin(settings.origin);
  const budget = limits(settings);
  const caller = globalThis.location?.origin;
  if (!caller || caller === 'null') throw new RemotePdfError('authorization');
  const { userId, current, review, input, bytes } =
    await privatePdfSnapshot(html, PERSONAL_FILE, budget.maxInputBytes, signal, assertDocument);
  const { capabilities, environment, digest } = await inspectOffer(origin, budget, signal, userId, current, bytes);
  const { expiresAt, fresh, reviewCopy, consume } = review(origin, environment?.digest);
  return Object.freeze({
    origin, capabilities, input, bytes, expiresAt, reviewCopy, environment,
    async run(consent: PdfApproval, onProgress: (state: RemotePdfProgress) => void, secret: string) {
      consume(consent);
      const key = await importKey(secret);
      fresh();
      return renderRemotePdf({
        kind: 'personal', html, capabilities, approvedInput: input, expiresAt, environment,
        async authorize({ job }, active) {
          await checkAccount(userId, active);
          fresh();
          if (await checkPdfCapabilities(origin, capabilities, active) !== digest) throw new PdfEnvironmentError();
          fresh();
          const issued = Math.floor(Date.now() / 1000);
          const message = (direction: 'job' | 'admit') => new TextEncoder().encode(
            personalProofMessage(direction, caller, origin, capabilities, job, input, issued),
          );
          const proof = await crypto.subtle.sign('HMAC', key, message('job'));
          fresh();
          return {
            token: 'omipdf3_' + issued + '.' + Array.from(new Uint8Array(proof), b => b.toString(16).padStart(2, '0')).join(''),
            async verifyAdmission(header: string | null) {
              return !!header && /^[a-f0-9]{64}$/.test(header) &&
                crypto.subtle.verify('HMAC', key, decodeHex(header), message('admit'));
            },
          };
        },
      }, origin, { signal, onProgress }, current);
    },
  });
}
