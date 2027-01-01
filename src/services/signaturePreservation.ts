import { requestJson, toBase64Url, type OmiPublicationSignature } from './authorSignatureApi';
import { canonicalJson, decodeBase64Url, sha256Hex, timestampDigest } from './publicationSignatureVerification';
import { signingReceipt, verifiedReceipt, type PublicationReceipt } from './publicationReceipt';
export { signingReceipt };
import { readSignatures } from './signatureStorage';

const endpoint = '/api/v1/signatures/evidence';
const encoder = new TextEncoder();
type Signature = OmiPublicationSignature;
export type PreservationOptions = { personal?: boolean; renewal: boolean; automatic: boolean; validation: boolean; portal?: string };
type Evidence = { chain: NonNullable<Signature['archive']>; cades: string | null; receipt?: PublicationReceipt | null };
export type PreservationAction = 'load' | 'renew' | 'attach' | 'external';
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

function post<T>(path: string, input: unknown) {
  return requestJson<T>(endpoint + path, { method: 'POST', body: JSON.stringify(input) });
}

export type ScheduleAction = 'status' | 'enable' | 'disable' | 'institutional';
export interface RenewalStatus {
  phase?: 'signed' | 'pending' | 'published' | 'archived';
  institutional?: boolean;
  allowInstitutional?: boolean;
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

// Neither a download nor a file may replace a prefix already in the manuscript.
// Check the shape and bounds before comparing or sending anything for verification.
function extendEvidence(signature: Signature, result: Evidence): Signature {
  const chain = signature.archive ?? [];
  if (!Array.isArray(result.chain) || result.chain.length < chain.length ||
      (result.cades !== null && (typeof result.cades !== 'string' || !result.cades)) ||
      (signature.qualifiedCades && signature.qualifiedCades !== result.cades)) throw Error('Conflicting evidence.');
  const next = {
    ...signature, ...(result.chain.length && { archive: result.chain }),
    ...(result.cades && { qualifiedCades: result.cades }),
  };
  readSignatures([next], signature.payload.manuscriptId);
  if (canonicalJson(result.chain.slice(0, chain.length)) !== canonicalJson(chain)) throw Error('Conflicting archive.');
  return next;
}

export async function personalQuery(signature: Signature) {
  const { query } = await post<{ query: string }>('/update', { ...await evidenceReference(signature), action: 'query' });
  if (!/^[A-Za-z0-9_-]{1,2048}$/.test(query)) throw Error('Invalid timestamp request.');
  return new Blob([new Uint8Array(decodeBase64Url(query))], { type: 'application/timestamp-query' });
}

export async function updateEvidence(signature: Signature, action: PreservationAction, file?: Blob) {
  if (file && (file.size < 12 || file.size > (action === 'external' ? 49152 : 98304))) throw Error('Invalid detached signature size.');
  const chain = signature.archive ?? [];
  const incoming = file && toBase64Url(await file.arrayBuffer());
  const result = await post<Evidence>('/update', {
    ...await evidenceReference(signature), action,
    ...(incoming && (action === 'external' ? { response: incoming } : { cades: incoming })),
  });
  const next = extendEvidence(signature, result);
  if ((action === 'attach' && result.cades !== incoming) ||
      (action === 'external' && result.chain.at(-1)?.response !== incoming) ||
      ((action === 'renew' || action === 'external') && result.chain.length !== chain.length + 1)) throw Error('Conflicting evidence.');
  if (action === 'load' && result.chain.length > chain.length) await verifyArchive(next);
  if (result.receipt) {
    const receipt = await verifiedReceipt(next, result.receipt);
    if (signature.publicationReceipt?.payload?.archive && !receipt.payload.archive) throw Error('Archive acknowledgment missing.');
    return { ...next, publicationReceipt: receipt };
  }
  return next;
}

function validInstant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export async function verifyArchive(signature: Signature) {
  const chain = signature.archive;
  if (!chain?.length) throw Error('No archive.');
  const report = await post<ArchiveReport>('/archive/verify', {
    base: await baseOf(signature), chain,
    ...(signature.qualifiedCades && { cadesDigest: await sha256Hex(decodeBase64Url(signature.qualifiedCades)) }),
  });
  if (!Array.isArray(report.times) || report.times.length !== chain.length ||
      report.times.some((time, i) => !validInstant(time) || (i > 0 && Date.parse(time) < Date.parse(report.times[i - 1]))) ||
      (signature.timestamp ? !validInstant(report.originalTime) || Date.parse(report.originalTime) > Date.parse(report.times[0])
        : report.originalTime !== undefined) ||
      (report.signerExpiresAt !== undefined && !validInstant(report.signerExpiresAt)) ||
      report.coversCades !== !!chain.at(-1)?.cadesDigest) throw Error('Invalid archive report.');
  return report;
}

const archiveModel = 'OMI-ARCHIVE-UPDATE';
const archiveVersion = '1.0';
const maxUpdateBytes = 524288 + 256; // existing chain limit plus the compact envelope

// The receipt fingerprint selects an existing signature, including its original
// timestamp. Only the verified timestamp chain authenticates the extension.
async function archiveTarget(signature: Signature) {
  if (signature.version !== '0.3.0') throw Error('Unsupported signature.');
  return sha256Hex(encoder.encode(await signingReceipt(signature)));
}

export async function exportArchiveUpdate(signature: Signature) {
  readSignatures([signature], signature.payload.manuscriptId);
  const target = await archiveTarget(signature);
  const report = await verifyArchive(signature);
  // Never send the manuscript, CAdES, author identity or server preferences to a recipient.
  const data = canonicalJson({ model: archiveModel, version: archiveVersion, target, chain: signature.archive });
  return { blob: new Blob([data], { type: 'application/json' }), name: target.slice(0, 16) + '.omi-archive.json', report };
}

export class ArchiveFileError extends Error {}
export class ArchiveCadesMismatch extends Error {}

export async function previewArchiveUpdate(signature: Signature, file: Blob) {
  let next: Signature;
  try {
    if (!file.size || file.size > maxUpdateBytes) throw Error();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const input = JSON.parse(text);
    if (input?.model !== archiveModel || input.version !== archiveVersion ||
        Object.keys(input).length !== 4 || !Array.isArray(input.chain) ||
        input.chain.length <= (signature.archive?.length ?? 0) || input.target !== await archiveTarget(signature))
      throw Error();
    next = extendEvidence(signature, { chain: input.chain, cades: signature.qualifiedCades ?? null });
    if (text !== canonicalJson(input)) throw Error();
  } catch { throw new ArchiveFileError('Expected a matching, strictly newer archive update.'); }
  const cades = signature.qualifiedCades && await sha256Hex(decodeBase64Url(signature.qualifiedCades));
  if (next.archive?.some(entry => entry.cadesDigest && entry.cadesDigest !== cades)) throw new ArchiveCadesMismatch();
  const report = await verifyArchive(next);
  return { previous: signature, next, report };
}

export async function verifyQualified(signature: Signature) {
  const result = await post<Qualification>('/qualified/verify', {
    base: await baseOf(signature), cades: signature.qualifiedCades,
  });
  if (result.qualification !== 'QESig' || typeof result.signedBy !== 'string' ||
      typeof result.certificate !== 'string') throw Error('No qualification.');
  return result;
}
