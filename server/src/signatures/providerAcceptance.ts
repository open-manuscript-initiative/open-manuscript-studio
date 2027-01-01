import { execFile } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { hash, renewArchive } from './archive.js';
import { configuredUrl, signingDocument, validateQualified } from './qualified.js';
import { planRenewal } from './renewalPolicy.js';
import { issueTimestamp, timestampRequired } from './timestamp.js';

// This operator tool deliberately has no database, identity or issuer imports.
// Never log provider URLs, paths, raw validation reports or exception messages.
type Scope = 'tsa' | 'qes' | 'all';
const exec = promisify(execFile);

async function readBounded(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error();
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw Error();
    return bytes.subarray(0, offset);
  } finally { await file.close(); }
}

async function trustStore(path: string) {
  if (!isAbsolute(path)) throw Error();
  const pem = (await readBounded(path, 4 * 1024 * 1024)).toString('utf8');
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [];
  if (!blocks.length || pem.match(/-----BEGIN /g)?.length !== blocks.length ||
      pem.match(/-----END /g)?.length !== blocks.length) throw Error();
  const now = Date.now();
  const active = blocks.map(block => new X509Certificate(block)).filter(cert =>
    cert.ca && cert.validFromDate.getTime() <= now && cert.validToDate.getTime() > now);
  if (!active.length) throw Error();
  return active.length;
}

async function configuration(scope: Scope) {
  const env = process.env;
  const issues: string[] = [];
  const automatic = env.OMI_ARCHIVE_AUTO_RENEW === 'true';
  const required = timestampRequired();
  const ca = env.OMI_TSA_CA_FILE;
  const archiveOnly = !!env.OMI_ARCHIVE_TSA_URL;
  const tsa = configuredUrl(env.OMI_ARCHIVE_TSA_URL || env.OMI_TSA_URL);
  const dss = configuredUrl(env.OMI_QES_DSS_URL);
  const portal = configuredUrl(env.OMI_QES_PORTAL_URL);
  let activeCas = 0;
  let commands: string[] = [];
  try {
    const { stdout } = await exec('openssl', ['list', '-commands'], {
      env: { PATH: env.PATH, LC_ALL: 'C' }, timeout: 5000, maxBuffer: 32768,
    });
    commands = stdout.split(/\s+/);
  } catch { /* Missing commands are reported below only for the selected services. */ }
  if (scope !== 'qes') {
    for (const key of ['OMI_TSA_REQUIRED', 'OMI_ARCHIVE_AUTO_RENEW', 'OMI_INSTITUTIONAL_RENEWAL', 'OMI_PUBLICATION_CHECKS']) {
      if (env[key] !== undefined && !['true', 'false'].includes(env[key])) issues.push(key);
    }
    if (archiveOnly && (required || !tsa)) issues.push('OMI_ARCHIVE_TSA_URL');
    if (!archiveOnly && (required || automatic || scope === 'tsa') && !tsa) issues.push('OMI_TSA_URL');
    if (env.OMI_INSTITUTIONAL_RENEWAL === 'true' && (env.DEPLOYMENT_MODE !== 'institutional' || !automatic))
      issues.push('OMI_INSTITUTIONAL_RENEWAL');
    if (ca || archiveOnly || required || automatic || scope === 'tsa') {
      if (!commands.includes('ts') || !commands.includes('cms')) issues.push('openssl-ts-cms');
      if (ca) activeCas = await trustStore(ca).catch(() => 0);
      if (!activeCas) issues.push('OMI_TSA_CA_FILE');
    }
  }
  if (scope !== 'tsa') {
    if (env.OMI_QES_PORTAL_URL && !portal) issues.push('OMI_QES_PORTAL_URL');
    if ((env.OMI_QES_DSS_URL || scope === 'qes') && !dss) issues.push('OMI_QES_DSS_URL');
    if ((dss || scope === 'qes') && !commands.includes('cms')) issues.push('openssl-cms');
  }
  return {
    scope, issues,
    ...(scope !== 'qes' && { timestamp: { required, automatic, archiveOnly, activeCas, endpoint: !!tsa } }),
    ...(scope !== 'tsa' && { qualified: { portal: !!portal, validator: !!dss } }),
  };
}

// A new artificial receipt for each handoff. The revision is derived from the
// random challenge so that an ordinary publication receipt cannot be submitted.
function syntheticBase(digest = randomBytes(32).toString('hex')) {
  return { digest, revisionDigest: hash('OMI-PROVIDER-TEST-1\n' + digest) };
}

function result(status: 'configuration-only' | 'passed' | 'blocked' | 'failed' | 'usage', details: object) {
  const code = status === 'usage' ? 2 : status === 'blocked' || status === 'failed' ? 1 : 0;
  return { code, output: JSON.stringify({ status, checkedAt: new Date().toISOString(), ...details }) + '\n' };
}

async function probeTsa() {
  const base = syntheticBase();
  let stage = 'original';
  try {
    const original = await issueTimestamp(base.digest, true);
    if (!original) throw Error();
    stage = 'renewal';
    const { report } = await renewArchive({ ...base, original: original.response }, []);
    const plan = planRenewal(report, false, true);
    return result(plan.issue ? 'failed' : 'passed', {
      scope: 'tsa', originalTime: report.originalTime, renewalTime: report.times[0],
      signerExpiresAt: plan.expiry, nextAt: plan.next, issue: plan.issue,
    });
  } catch { return result('failed', { scope: 'tsa', stage }); }
}

async function probeQes(receiptPath: string, signaturePath: string) {
  let stage = 'receipt';
  try {
    const receipt = await readBounded(receiptPath, 512);
    const digest = /^Author evidence SHA-256 ([a-f0-9]{64})$/m.exec(receipt.toString('utf8'))?.[1];
    if (!digest) throw Error();
    const base = syntheticBase(digest);
    if (!receipt.equals(signingDocument(base))) throw Error();
    stage = 'signature-file';
    const signature = await readBounded(signaturePath, 98304);
    stage = 'binding';
    const { qualification } = await validateQualified(base, signature.toString('base64url'), () => {
      stage = 'validation';
    });
    return result('passed', { scope: 'qes', receiptSha256: hash(receipt), qualification });
  } catch { return result('failed', { scope: 'qes', stage }); }
}

export async function signatureAcceptance(args: string[]) {
  const [action = 'check', option, receipt, signature] = args;
  if (action === 'receipt' && args.length === 1)
    return { code: 0, output: signingDocument(syntheticBase()).toString('utf8') };

  // Match the exact invocation before any file access or external request.
  if (action === 'check' && args.length <= 2 && (option === undefined || option === 'tsa' || option === 'qes')) {
    const check = await configuration(option ?? 'all');
    return result(check.issues.length ? 'blocked' : 'configuration-only', check);
  }
  const tsa = action === 'tsa' && args.length === 2 && option === '--allow-two-requests';
  const qes = action === 'qes' && args.length === 4 && option === '--allow-validation';
  if (!tsa && !qes) return result('usage', { commands: [
    'check [tsa|qes]', 'receipt', 'tsa --allow-two-requests', 'qes --allow-validation RECEIPT FILE.p7s',
  ] });
  const check = await configuration(tsa ? 'tsa' : 'qes');
  if (check.issues.length) return result('blocked', check);
  return tsa ? probeTsa() : probeQes(receipt!, signature!);
}
