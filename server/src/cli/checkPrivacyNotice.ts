import 'dotenv/config';
import { loadPrivacyNotice } from '../config/privacyNotice.js';

// A deployment check, not an API startup condition. Existing operator files
// must not bring down unrelated Studio services when this check is introduced.
const editorialMarker = /\[\s*(?:ellenőrizendő|döntés(?:\s+szükséges)?|egyeztetendő|jóváhagyandó|élesítés\s+előtt|todo|fixme|tbd|to\s+verify|decision\s+required|to\s+be\s+confirmed)(?=\s|:|\]|$)/iu;

function hasEditorialMarker(value: unknown): boolean {
  if (typeof value === 'string') return editorialMarker.test(value.normalize('NFC'));
  return value !== null && typeof value === 'object' && Object.values(value).some(hasEditorialMarker);
}

try {
  const result = loadPrivacyNotice(process.env.OMI_PRIVACY_CONFIG_PATH);
  // Inspect decoded values (including escaped brackets) without logging any
  // operator-supplied content, personal details, file paths or field values.
  if (result.configured && hasEditorialMarker(result.notice)) {
    console.error('Privacy notice contains an editorial marker. Resolve review notes before deployment.');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ configured: result.configured, legalCertification: false }));
    if (!result.configured) process.exitCode = 1;
  }
} catch {
  console.error('Privacy notice configuration is invalid. Review the public JSON schema and operator runbook.');
  process.exitCode = 1;
}
