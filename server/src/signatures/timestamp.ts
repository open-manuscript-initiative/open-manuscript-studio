import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const maxBytes = 49152;
const imprint = /^[a-f0-9]{64}$/;
export class TimestampUnavailableError extends Error {}

export function timestampRequired() {
  return !!process.env.OMI_TSA_URL || process.env.OMI_TSA_REQUIRED === 'true';
}

// OpenSSL validates the TSA certificate chain, timeStamping EKU, signed
// attributes, imprint and (at issuance) the fresh query nonce.
async function withTimestamp<T>(digest: string, operation: (dir: string, ca: string) => Promise<T>) {
  const ca = process.env.OMI_TSA_CA_FILE;
  if (!ca || !isAbsolute(ca) || !imprint.test(digest)) throw Error('Timestamp trust store unavailable.');
  const dir = await mkdtemp(join(tmpdir(), 'omi-ts-'));
  try { return await operation(dir, ca); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

async function openssl(cwd: string, ...args: string[]) {
  const { stdout } = await run('openssl', ['ts', ...args], { cwd, timeout: 5000, maxBuffer: 131072,
    env: { PATH: process.env.PATH, LC_ALL: 'C' } });
  return stdout;
}

// Extract the actual CMS signer, not the first certificate in a possibly
// unordered bag. This runs only after openssl ts verified the signature,
// imprint, timeStamping purpose and chain against the configured CA file.
async function signerExpiry(dir: string) {
  await openssl(dir, '-reply', '-in', 'response.tsr', '-token_out', '-out', 'token.der');
  await run('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', 'token.der',
    '-noverify', '-signer', 'signer.pem', '-out', 'content.der'], {
    cwd: dir, timeout: 5000, maxBuffer: 131072, env: { PATH: process.env.PATH, LC_ALL: 'C' },
  });
  const pem = await readFile(join(dir, 'signer.pem'), 'utf8');
  if (pem.match(/-----BEGIN CERTIFICATE-----/g)?.length !== 1) throw Error('Ambiguous TSA signer.');
  return new X509Certificate(pem).validToDate.toISOString();
}

async function verify(dir: string, ca: string, digest: string, response: Buffer, fresh: boolean, witnessedAt?: number) {
  if (!response.length || response.length > maxBytes) throw Error('Invalid timestamp length.');
  await writeFile(join(dir, 'response.tsr'), response, { mode: 0o600 });
  const args = ['-verify', '-in', 'response.tsr', '-CAfile', ca];
  // Only an already verified successor can witness an older token.
  if (witnessedAt !== undefined) args.push('-attime', String(Math.floor(witnessedAt / 1000)));
  if (fresh) await openssl(dir, ...args, '-queryfile', 'request.tsq');
  await openssl(dir, ...args, '-digest', digest, '-sha256');
  const text = await openssl(dir, '-reply', '-in', 'response.tsr', '-text');
  const date = /^Time stamp: (.+ GMT)$/m.exec(text)?.[1];
  if (!/^Hash Algorithm: sha256$/im.test(text) || !date || !Number.isFinite(Date.parse(date))) throw Error('Invalid timestamp.');
  const instant = Date.parse(date);
  if (instant > (witnessedAt ?? Date.now() + 300000)) throw Error('Timestamp chronology mismatch.');
  return new Date(instant).toISOString();
}

export async function inspectTimestamp(digest: string, token: string, witnessedAt?: number, includeSigner = false) {
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.toString('base64url') !== token) throw Error('Invalid timestamp.');
  return withTimestamp(digest, async (dir, ca) => {
    const time = await verify(dir, ca, digest, bytes, false, witnessedAt);
    // Unsupported metadata extraction must not prevent manual verification.
    const expiresAt = includeSigner ? await signerExpiry(dir).catch(() => undefined) : undefined;
    return { time, expiresAt };
  });
}

export async function verifyTimestamp(digest: string, token: string, witnessedAt?: number) {
  return (await inspectTimestamp(digest, token, witnessedAt)).time;
}

// A personal TSA uses a file exchange. No caller-supplied URL or credentials
// enter Studio. The server persists the challenge until the matching reply.
export async function externalQuery(digest: string) {
  return withTimestamp(digest, async dir => {
    await openssl(dir, '-query', '-digest', digest, '-sha256', '-cert', '-out', 'request.tsq');
    return (await readFile(join(dir, 'request.tsq'))).toString('base64url');
  });
}

export async function checkExternalReply(digest: string, query: string, response: string) {
  const bytes = Buffer.from(response, 'base64url');
  if (bytes.toString('base64url') !== response) throw Error('Invalid timestamp encoding.');
  await withTimestamp(digest, async (dir, ca) => {
    await writeFile(join(dir, 'request.tsq'), Buffer.from(query, 'base64url'), { mode: 0o600 });
    await verify(dir, ca, digest, bytes, true);
  });
}

export async function issueTimestamp(digest: string, archive = false) {
  const archiveUrl = archive && process.env.OMI_ARCHIVE_TSA_URL;
  if (!archiveUrl && !timestampRequired()) return;
  try {
    const url = new URL(archiveUrl || process.env.OMI_TSA_URL || '');
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid TSA URL.');
    return await withTimestamp(digest, async (dir, ca) => {
      await openssl(dir, '-query', '-digest', digest, '-sha256', '-cert', '-out', 'request.tsq');
      const reply = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
        body: new Uint8Array(await readFile(join(dir, 'request.tsq'))) });
      if (!reply.ok || reply.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/timestamp-reply' ||
          !reply.body) throw Error('Unexpected TSA response.');
      const reader = reply.body.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { await reader.cancel(); throw Error('Timestamp too large.'); }
        parts.push(value);
      }
      const bytes = Buffer.concat(parts);
      await verify(dir, ca, digest, bytes, true);
      return { format: 'RFC3161' as const, response: bytes.toString('base64url') };
    });
  } catch { throw new TimestampUnavailableError('A trusted RFC 3161 timestamp could not be obtained. Signature not saved.'); }
}
