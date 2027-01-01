import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// All certificates and the timestamp response exist only for this test.
export function localTsa(t, validator) {
  const cwd = mkdtempSync(join(tmpdir(), 'omi-test-tsa-'));
  const env = process.env;
  process.env = { ...env };
  t.after(() => { process.env = env; rmSync(cwd, { force: true, recursive: true }); });
  const put = (name, value) => writeFileSync(join(cwd, name), value);
  const openssl = (...args) => execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  process.env.OMI_TSA_URL = 'https://tsa.example.test/';
  for (const ca of ['ca', 'other']) {
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1095', '-subj', '/CN=' + ca,
      '-keyout', ca + '.key', '-out', ca + '.pem', '-addext', 'basicConstraints=critical,CA:TRUE');
  }
  put('ext.cnf', 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,timeStamping\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\n');
  function rotateSigner(days) {
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=Test TSA', '-keyout', 'tsa.key', '-out', 'tsa.csr');
    openssl('x509', '-req', '-in', 'tsa.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
      '-days', String(days), '-extfile', 'ext.cnf', '-out', 'tsa.pem');
  }
  rotateSigner(2);
  put('serial', '01\n');
  put('tsa.cnf', `[tsa]
default_tsa=test
[test]
serial=serial
signer_cert=tsa.pem
certs=ca.pem
signer_key=tsa.key
signer_digest=sha256
default_policy=1.2.3.4
digests=sha256
accuracy=secs:1
ordering=no
tsa_name=yes
ess_cert_id_chain=no
ess_cert_id_alg=sha256
`);
  process.env.OMI_TSA_CA_FILE = join(cwd, 'ca.pem');
  let replay = false, requests = 0, onRequest;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (validator && url.href === 'https://validator.example.test/') return validator();
    assert.equal(url.href, 'https://tsa.example.test/');
    assert.equal(init.redirect, 'error');
    requests++;
    if (onRequest) {
      const once = onRequest;
      onRequest = undefined;
      const result = await once();
      if (result) return result;
    }
    if (!replay) {
      put('request.tsq', init.body);
      openssl('ts', '-reply', '-config', 'tsa.cnf', '-queryfile', 'request.tsq', '-out', 'token.tsr');
    }
    return new Response(new Uint8Array(readFileSync(join(cwd, 'token.tsr'))), {
      headers: { 'Content-Type': 'application/timestamp-reply' },
    });
  });
  return {
    rotateSigner,
    respond(bytes) {
      put('personal.tsq', Buffer.from(bytes));
      openssl('ts', '-reply', '-config', 'tsa.cnf', '-queryfile', 'personal.tsq', '-out', 'personal.tsr');
      return [...readFileSync(join(cwd, 'personal.tsr'))];
    },
    replay() { replay = true; },
    get requests() { return requests; },
    once(callback) { onRequest = callback; },
    changeAuthority() { process.env.OMI_TSA_CA_FILE = join(cwd, 'other.pem'); },
  };
}
