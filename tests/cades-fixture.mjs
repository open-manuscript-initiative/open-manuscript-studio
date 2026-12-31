import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Real detached CMS cryptography with a synthetic, non-qualified certificate.
// Only the DSS transport/report is simulated. Never use a public validation site.
export function testSigner(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'omi-detached-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const openssl = (...args) => execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=Fixture signer',
    '-keyout', 'key.pem', '-out', 'signer.pem');
  return (content, attached = false) => {
    writeFileSync(join(cwd, 'receipt.txt'), content);
    openssl('cms', '-sign', '-cades', '-binary', '-in', 'receipt.txt', '-out', 'proof.der', '-outform', 'DER',
      '-signer', 'signer.pem', '-inkey', 'key.pem', ...(attached ? ['-nodetach'] : []));
    return readFileSync(join(cwd, 'proof.der')).toString('base64url');
  };
}

export function dssReport(level = 'QESIG', indication = 'TOTAL_PASSED') {
  return Response.json({ simpleReport: {
    signaturesCount: 1, validSignaturesCount: 1,
    signatureOrTimestampOrEvidenceRecord: [{
      signatureFormat: 'CAdES_BASELINE_B', signedBy: 'Fixture signer', signatureLevel: { value: level }, indication,
    }],
  } });
}
