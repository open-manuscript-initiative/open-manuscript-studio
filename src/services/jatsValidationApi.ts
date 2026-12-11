import { capturePublicationProcessor } from './publicationProcessor';
import { readValidationResponse, validationSha256 } from './validationResponse';

export interface JatsSchemaDiagnostic {
  code: 'dtd-validity-error' | 'unsafe-xml' | 'invalid-request';
  severity: 'error';
  message: string;
  line?: number;
}

export interface JatsSchemaValidationResult {
  standard: 'NISO JATS';
  version: '1.4';
  tagSet: 'articleauthoring';
  schema: 'DTD';
  schemaVariant: 'MathML3';
  schemaPackage: string;
  engine: string;
  valid: boolean;
  diagnostics: JatsSchemaDiagnostic[];
}

const MAX_XML_BYTES = 6 * 1024 * 1024;

export async function validateJatsSchema(
  xml: string,
  signal?: AbortSignal,
): Promise<JatsSchemaValidationResult> {
  const operation = AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]);
  operation.throwIfAborted();
  const bytes = new TextEncoder().encode(xml);
  if (!xml.trim() || bytes.byteLength > MAX_XML_BYTES) throw new Error('Invalid JATS XML or validation size limit exceeded.');
  // The already explicitly selected provider may validate JATS too. If no
  // provider has been chosen, ask instead of uploading to the Studio API.
  const processor = await capturePublicationProcessor(operation);
  const local = processor.kind === 'workstation';
  const response = await processor.post('/validate/jats',
    local ? 'application/xml' : 'application/json', 'application/json',
    local ? bytes : JSON.stringify({ xml }), operation);
  const raw = await readValidationResponse(response, 512 * 1024, operation);
  const result = raw as (JatsSchemaValidationResult & { xmlSha256?: string }) | null;
  if (!result || result.standard !== 'NISO JATS' || result.version !== '1.4' ||
      result.tagSet !== 'articleauthoring' || result.schema !== 'DTD' || result.schemaVariant !== 'MathML3' ||
      result.schemaPackage !== '@jats4r/dtds@0.0.10' || result.engine !== 'libxml2-wasm@0.7.2' ||
      typeof result.valid !== 'boolean' || !Array.isArray(result.diagnostics) || result.diagnostics.length > 100 ||
      result.valid !== (result.diagnostics.length === 0) ||
      !result.diagnostics.every(item => item && ['dtd-validity-error', 'unsafe-xml', 'invalid-request'].includes(item.code) &&
        item.severity === 'error' && typeof item.message === 'string' && item.message.length <= 2000 &&
        (item.line === undefined || (Number.isSafeInteger(item.line) && item.line > 0)))) {
    throw new Error('Invalid JATS validation evidence.');
  }
  if (local && result.xmlSha256 !== await validationSha256(bytes)) {
    throw new Error('JATS validation receipt does not match the submitted XML.');
  }
  operation.throwIfAborted();
  processor.assertCurrent();
  return result;
}
