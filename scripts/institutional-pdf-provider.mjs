/** Independent institutional renderer. The Studio API signs a job commitment.
 * Only this process receives the source, client nonce and isolated worker result.
 */
import { createPublicKey, verify } from 'node:crypto';
import { createPdfProviderHandler, digest, startPdfProvider } from './private-pdf-provider.mjs';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL,
  institutionalCapabilities,
} from '../src/services/institutionalPdfProtocol.ts';

function providerConfig({ origin, host, region, verifyKey }) {
  const capabilities = institutionalCapabilities(region);
  if (typeof verifyKey !== 'string' || verifyKey.length !== 60) throw new Error('Invalid verification key.');
  const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(verifyKey, 'base64') });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ type: 'spki', format: 'der' }).toString('base64') !== verifyKey) {
    throw new Error('Invalid verification key.');
  }
  function authorize(auth, job, input) {
    const match = /^Bearer omipdf2_([1-9]\d{9})\.([A-Za-z0-9_-]{86})\.([a-f0-9]{64})$/.exec(auth);
    if (!match) return;
    const issued = Number(match[1]);
    const signature = Buffer.from(match[2], 'base64url');
    const proof = digest(Buffer.from(match[3], 'hex'));
    const message = JSON.stringify([INSTITUTIONAL_PROTOCOL, 'https://' + host, region, job, input, proof, issued]);
    if (signature.toString('base64url') !== match[2] || !verify(null, Buffer.from(message), key, signature)) return;
    return issued;
  }
  return { origin, host, path: INSTITUTIONAL_PATH, fileName: INSTITUTIONAL_FILE, capabilities, authorize };
}

export function createInstitutionalPdfHandler({ render, notBefore, workerSocket, environmentBytes, ...options }) {
  return createPdfProviderHandler({ ...providerConfig(options), render, notBefore, workerSocket, environmentBytes });
}

async function main() {
  const { OMI_INSTITUTIONAL_PDF_ORIGIN: origin, OMI_INSTITUTIONAL_PDF_HOST: host,
    OMI_INSTITUTIONAL_PDF_REGION: region, OMI_INSTITUTIONAL_PDF_VERIFY_KEY: verifyKey,
    OMI_INSTITUTIONAL_PDF_BIND: bind, OMI_INSTITUTIONAL_PDF_CERT: certPath,
    OMI_INSTITUTIONAL_PDF_KEY: keyPath } = process.env;
  await startPdfProvider(providerConfig({ origin, host, region, verifyKey }), {
    owner: 'institutional-pdf', bind, certPath, keyPath,
    environmentFile: process.env.OMI_INSTITUTIONAL_PDF_ENVIRONMENT_FILE,
  });
  console.log('Institutional PDF provider listening.');
}

if (import.meta.main) {
  main().catch(() => {
    console.error('Institutional PDF provider unavailable. Check HTTPS, configuration and isolated worker.');
    process.exitCode = 1;
  });
}
