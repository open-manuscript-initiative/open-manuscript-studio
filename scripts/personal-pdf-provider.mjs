/** Independent personal VPS renderer. The owner provisions a dedicated key
 * out of band. Studio never receives the key or the manuscript. */
import { createHmac, createSecretKey, timingSafeEqual } from 'node:crypto';
import { createPdfProviderHandler, startPdfProvider } from './private-pdf-provider.mjs';
import {
  PERSONAL_FILE, PERSONAL_INSPECTION_ORIGINS, PERSONAL_LIMITS, PERSONAL_PATH, PERSONAL_SECRET,
  personalCapabilities, personalProofMessage,
} from '../src/services/personalPdfProtocol.ts';

function providerConfig({ origin, host, secret, terms, inspectionOrigin, nativeExportOrigin }) {
  if (nativeExportOrigin !== undefined) {
    if (origin !== undefined || inspectionOrigin !== undefined || !PERSONAL_INSPECTION_ORIGINS.includes(nativeExportOrigin)) {
      throw new Error('Choose one dedicated native PDF export origin.');
    }
    origin = nativeExportOrigin;
  } else if (PERSONAL_INSPECTION_ORIGINS.includes(origin)) {
    throw new Error('Use the native export setting for packaged clients.');
  }
  if (inspectionOrigin !== undefined && (!PERSONAL_INSPECTION_ORIGINS.includes(inspectionOrigin) ||
      inspectionOrigin === origin)) throw new Error('Invalid read-only native origin.');
  if (typeof secret !== 'string' || !PERSONAL_SECRET.test(secret)) throw new Error('Invalid personal PDF secret.');
  const key = createSecretKey(Buffer.from(secret.slice('omipdf3_'.length), 'hex'));
  const capabilities = personalCapabilities(terms);
  function proof(direction, job, input, issued) {
    const message = personalProofMessage(direction, origin, 'https://' + host, capabilities, job, input, issued);
    return createHmac('sha256', key).update(message).digest();
  }
  function authorize(auth, job, input) {
    const match = /^Bearer omipdf3_([1-9]\d{9})\.([a-f0-9]{64})$/.exec(auth);
    if (!match) return;
    const issued = Number(match[1]);
    if (timingSafeEqual(proof('job', job, input, issued), Buffer.from(match[2], 'hex'))) return issued;
  }
  function admit(job, input, issued) {
    return proof('admit', job, input, issued).toString('hex');
  }
  return { origin, host, inspectionOrigin, nativeExport: nativeExportOrigin !== undefined, path: PERSONAL_PATH, fileName: PERSONAL_FILE, capabilities, authorize, admit };
}

export function createPersonalPdfHandler({ render, notBefore, workerSocket, environmentBytes, ...options }) {
  return createPdfProviderHandler({ ...providerConfig(options), render, notBefore, workerSocket, environmentBytes });
}

function integer(value, fallback) {
  if (value === undefined) return fallback;
  if (!/^(0|[1-9]\d{0,8})$/.test(value)) throw new Error('Invalid personal PDF limit.');
  return Number(value);
}

async function main() {
  const {
    OMI_PERSONAL_PDF_ORIGIN: origin, OMI_PERSONAL_PDF_HOST: host, OMI_PERSONAL_PDF_SECRET: secret,
    OMI_PERSONAL_PDF_BIND: bind, OMI_PERSONAL_PDF_CERT: certPath, OMI_PERSONAL_PDF_KEY: keyPath,
  } = process.env;
  delete process.env.OMI_PERSONAL_PDF_SECRET;
  const terms = {
    region: process.env.OMI_PERSONAL_PDF_REGION,
    costMicros: integer(process.env.OMI_PERSONAL_PDF_COST_MICROS, PERSONAL_LIMITS.costMicros),
    maxInputBytes: integer(process.env.OMI_PERSONAL_PDF_MAX_INPUT_BYTES, PERSONAL_LIMITS.maxInputBytes),
    maxOutputBytes: integer(process.env.OMI_PERSONAL_PDF_MAX_OUTPUT_BYTES, PERSONAL_LIMITS.maxOutputBytes),
    retentionSeconds: integer(process.env.OMI_PERSONAL_PDF_RETENTION_SECONDS, PERSONAL_LIMITS.retentionSeconds),
    maxRenderSeconds: integer(process.env.OMI_PERSONAL_PDF_MAX_RENDER_SECONDS, PERSONAL_LIMITS.maxRenderSeconds),
  };
  await startPdfProvider(providerConfig({ origin, host, secret, terms,
    nativeExportOrigin: process.env.OMI_PERSONAL_PDF_NATIVE_EXPORT_ORIGIN,
    inspectionOrigin: process.env.OMI_PERSONAL_PDF_INSPECTION_ORIGIN, }), {
    owner: 'personal-pdf', bind, certPath, keyPath,
    environmentFile: process.env.OMI_PERSONAL_PDF_ENVIRONMENT_FILE,
  });
  console.log('Personal PDF provider listening.');
}

if (import.meta.main) {
  main().catch(() => {
    console.error('Personal PDF provider unavailable. Check HTTPS, configuration and isolated worker.');
    process.exitCode = 1;
  });
}
