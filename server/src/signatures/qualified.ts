import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ContentInfo, SignedData, id_data, id_signedData } from '@peculiar/asn1-cms';
import { AsnParser, AsnSerializer } from '@peculiar/asn1-schema';
import { z } from 'zod';
import { hash, type ArchiveBase } from './archive.js';

const run = promisify(execFile);
export const cadesSchema = z.string().min(16).max(131072).regex(/^[A-Za-z0-9_-]+$/);

export function configuredUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search) return url;
  } catch { /* Invalid deployment setting. */ }
}

export function evidenceOptions() {
  return {
    portal: configuredUrl(process.env.OMI_QES_PORTAL_URL)?.href,
    validation: !!configuredUrl(process.env.OMI_QES_DSS_URL),
    personal: !!process.env.OMI_TSA_CA_FILE,
    renewal: !(process.env.OMI_ARCHIVE_TSA_URL && (process.env.OMI_TSA_URL || process.env.OMI_TSA_REQUIRED === 'true')) &&
      !!configuredUrl(process.env.OMI_ARCHIVE_TSA_URL || process.env.OMI_TSA_URL) && !!process.env.OMI_TSA_CA_FILE,
  };
}

export function signingDocument(base: ArchiveBase) {
  return Buffer.from(['Open Manuscript Studio / OMI-QES-1', 'Manuscript revision SHA-256 ' + base.revisionDigest,
    'Author evidence SHA-256 ' + base.digest, 'Original timestamp SHA-256 ' +
      (base.original ? hash(Buffer.from(base.original, 'base64url')) : 'absent'), ''].join('\n'), 'utf8');
}

async function verifyDetached(cms: Buffer, content: Buffer) {
  const info = AsnParser.parse(cms, ContentInfo);
  if (info.contentType !== id_signedData || !Buffer.from(AsnSerializer.serialize(info)).equals(cms))
    throw Error('Expected one DER CMS signature.');
  const signed = AsnParser.parse(info.content, SignedData);
  if (signed.signerInfos.length !== 1 || signed.encapContentInfo.eContent !== undefined ||
      signed.encapContentInfo.eContentType !== id_data) throw Error('Expected a single detached signer.');
  const dir = await mkdtemp(join(tmpdir(), 'omi-qes-'));
  try {
    await writeFile(join(dir, 'signature.p7s'), cms, { mode: 0o600 });
    await writeFile(join(dir, 'receipt.txt'), content, { mode: 0o600 });
    // This first step only verifies the binding to the exact Studio receipt.
    // Qualification and chain validation are delegated to the configured DSS.
    await run('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', 'signature.p7s',
      '-content', 'receipt.txt', '-noverify', '-signer', 'signer.pem', '-out', 'verified.txt'],
    { cwd: dir, timeout: 5000, maxBuffer: 32768, env: { PATH: process.env.PATH, LC_ALL: 'C' } });
    if (!(await readFile(join(dir, 'verified.txt'))).equals(content)) throw Error('Receipt mismatch.');
    return new X509Certificate(await readFile(join(dir, 'signer.pem'))).fingerprint256;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const reportSchema = z.object({ simpleReport: z.object({
  signaturesCount: z.literal(1), validSignaturesCount: z.literal(1),
  signatureOrTimestampOrEvidenceRecord: z.array(z.object({
    indication: z.literal('TOTAL_PASSED'),
    signatureFormat: z.string().regex(/^CAdES[-_]BASELINE[-_](B|T|LT|LTA)$/i),
    signatureLevel: z.object({ value: z.enum(['QESIG', 'QESig']) }),
    signedBy: z.string().min(1).max(512),
  })).length(1),
}) });

export async function validateQualified(base: ArchiveBase, encoded: string, beforeSubmission?: () => void) {
  const url = configuredUrl(process.env.OMI_QES_DSS_URL);
  if (!url) throw Error('DSS validator not configured.');
  const cms = Buffer.from(cadesSchema.parse(encoded), 'base64url');
  if (cms.toString('base64url') !== encoded) throw Error('Non-canonical CMS.');
  const content = signingDocument(base);
  const certificate = await verifyDetached(cms, content);
  beforeSubmission?.();
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      signedDocument: { name: 'signature.p7s', bytes: cms.toString('base64') },
      originalDocuments: [{ name: 'receipt.txt', bytes: content.toString('base64') }],
    }),
  });
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
    throw Error('No validation report.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4194304) { await reader.cancel(); throw Error('Validation report too large.'); }
    parts.push(value);
  }
  const result = reportSchema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
  const signer = result.simpleReport.signatureOrTimestampOrEvidenceRecord[0]!;
  return { certificate, signedBy: signer.signedBy, qualification: 'QESig' as const };
}
