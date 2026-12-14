import { fontFamilyKey, parsePdfEnvironment, PDF_ENVIRONMENT_MAX_BYTES, type PdfEnvironment } from './pdfEnvironmentProtocol';

export async function readDeclaration(file: Blob) {
  if (!file.size || file.size > PDF_ENVIRONMENT_MAX_BYTES) throw new RangeError();
  return parsePdfEnvironment(new Uint8Array(await file.arrayBuffer()));
}

function inventory(environment: PdfEnvironment) {
  const entries = new Map<string, { name: string; value: string }>();
  for (const { family, versions } of environment.fonts) {
    // Raw fontconfig integers avoid rounding. Zero denotes an unknown revision.
    const value = [...versions].sort((a, b) => a - b).map(n => n || '?').join(', ');
    entries.set('font:' + fontFamilyKey(family), { name: family, value });
  }
  for (const { condition, version, sha256 } of environment.iccProfiles) {
    entries.set('icc:' + condition, { name: 'ICC · ' + condition.toUpperCase(), value: version + ' · SHA-256 ' + sha256 });
  }
  return entries;
}

// Both inputs have passed the same version-pinned declaration parser.
export function comparePdfEnvironments(previous: PdfEnvironment, current: PdfEnvironment) {
  const before = inventory(previous);
  const after = inventory(current);
  const changes = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key);
    const next = after.get(key);
    if (old?.value === next?.value) continue;
    const kind: 'added' | 'removed' | 'changed' = !old ? 'added' : !next ? 'removed' : 'changed';
    changes.push({ key, kind, name: (next ?? old)!.name, before: old?.value, after: next?.value } as const);
  }
  return {
    changes,
    unknown: [previous, current].some(env => env.fonts.some(font => font.versions.includes(0))),
    empty: !before.size || !after.size,
  };
}
