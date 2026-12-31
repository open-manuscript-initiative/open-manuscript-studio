import { requestJson, toBase64Url, type OmiPublicationSignature } from './authorSignatureApi';
import { canonicalJson, decodeBase64Url, sha256Hex, timestampDigest } from './publicationSignatureVerification';
import { readSignatures } from './signatureStorage';

const endpoint = '/api/signatures/evidence';
const encoder = new TextEncoder();
type Signature = OmiPublicationSignature;
export type PreservationOptions = { renewal: boolean; automatic: boolean; validation: boolean; portal?: string };
type Evidence = { chain: NonNullable<Signature['archive']>; cades: string | null };
export type PreservationAction = 'load' | 'renew' | 'attach';
export type ArchiveReport = { times: string[]; signerExpiresAt?: string; originalTime?: string; coversCades: boolean };
export type Qualification = { certificate: string; signedBy: string; qualification: 'QESig' };

export async function preservationOptions() {
  const options = await requestJson<PreservationOptions>(endpoint + '/options', { cache: 'no-store' });
  if (options.portal) {
    const url = new URL(options.portal);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) delete options.portal;
  }
  return options;
}

async function baseOf(signature: Signature) {
  return {
    digest: await timestampDigest(signature),
    revisionDigest: signature.payload.stateDigest.value,
    ...(signature.timestamp && { original: signature.timestamp.response }),
  };
}

export async function signingReceipt(signature: Signature) {
  const base = await baseOf(signature);
  return ['Open Manuscript Studio / OMI-QES-1', 'Manuscript revision SHA-256 ' + base.revisionDigest,
    'Author evidence SHA-256 ' + base.digest, 'Original timestamp SHA-256 ' +
      (base.original ? await sha256Hex(decodeBase64Url(base.original)) : 'absent'), ''].join('\n');
}

function post<T>(path: string, input: unknown) {
  return requestJson<T>(endpoint + path, { method: 'POST', body: JSON.stringify(input) });
}

export type ScheduleAction = 'status' | 'enable' | 'disable';
export interface RenewalStatus {
  available: boolean;
  enabled: boolean;
  newer: boolean;
  nextAt: string | null;
  expiresAt: string | null;
  lastRenewedAt: string | null;
  issue: 'retry' | 'failed' | 'authorization' | 'short' | 'capacity' | 'expiry' | null;
}

async function evidenceReference(signature: Signature) {
  const head = await sha256Hex(encoder.encode(canonicalJson({
    chain: signature.archive ?? [], cades: signature.qualifiedCades ?? null,
  })));
  return { signatureId: signature.signatureId, base: await baseOf(signature), head };
}

export async function renewalSchedule(signature: Signature, action: ScheduleAction = 'status') {
  return post<RenewalStatus>('/schedule', { ...await evidenceReference(signature), action });
}

export async function updateEvidence(signature: Signature, action: PreservationAction, file?: Blob) {
  if (file && (file.size < 12 || file.size > 98304)) throw Error('Invalid detached signature size.');
  const chain = signature.archive ?? [];
  const cades = signature.qualifiedCades ?? null;
  const incoming = file && toBase64Url(await file.arrayBuffer());
  const result = await post<Evidence>('/update', {
    ...await evidenceReference(signature), action,
    ...(incoming && { cades: incoming }),
  });
  // Only extend the local record, including after a lost response. An older
  // backup or another document with a reused ID must never roll it back.
  if (!Array.isArray(result.chain) || result.chain.length < chain.length ||
      canonicalJson(result.chain.slice(0, chain.length)) !== canonicalJson(chain) ||
      (cades && cades !== result.cades) || (action === 'attach' && result.cades !== incoming) ||
      (action === 'renew' && result.chain.length !== chain.length + 1)) throw Error('Conflicting evidence.');
  const next = {
    ...signature, ...(result.chain.length && { archive: result.chain }),
    ...(result.cades && { qualifiedCades: result.cades }),
  };
  readSignatures([next], signature.payload.manuscriptId);
  return next;
}

export async function verifyArchive(signature: Signature) {
  const report = await post<ArchiveReport>('/archive/verify', {
    base: await baseOf(signature), chain: signature.archive,
    ...(signature.qualifiedCades && { cadesDigest: await sha256Hex(decodeBase64Url(signature.qualifiedCades)) }),
  });
  if (!report.times?.length || report.times.length !== signature.archive?.length ||
      !report.times.every(time => Number.isFinite(Date.parse(time)))) throw Error('Invalid archive report.');
  return report;
}

export async function verifyQualified(signature: Signature) {
  const result = await post<Qualification>('/qualified/verify', {
    base: await baseOf(signature), cades: signature.qualifiedCades,
  });
  if (result.qualification !== 'QESig' || typeof result.signedBy !== 'string' ||
      typeof result.certificate !== 'string') throw Error('No qualification.');
  return result;
}
