import { buildSync } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// One immutable program contains the OMI validators, language dictionaries,
// print UI and sandboxed renderer. No dynamic imports survive a cold restart.
export function buildOfflinePrint(viewer: string, viewerHash: string) {
  const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));
  const options = { bundle: true, minify: true, write: false, format: 'iife' as const, target: 'es2022' };
  const script = buildSync({
    ...options, entryPoints: [local('../src/offlinePrint/main.tsx')], jsx: 'automatic',
    define: { __OMI_OFFLINE_VIEWER__: JSON.stringify(viewer), 'import.meta.env.BASE_URL': '"/"' },
  }).outputFiles[0].text;
  if (/<\/script/i.test(script)) throw new Error('Invalid offline print bundle');
  const hash = createHash('sha256').update(script).digest('base64');
  const html = readFileSync(local('offline-print.html'), 'utf8')
    .replace('APP_HASH', `'sha256-${hash}'`).replace('VIEWER_HASH', `'sha256-${viewerHash}'`)
    .replace('APP_SCRIPT', () => script);
  const bytes = Buffer.from(html);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('Offline printing exceeds its size budget');
  const kit = { digest: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
  const worker = buildSync({
    ...options, entryPoints: [local('offline-worker.js')], define: { __OMI_PRINT_KIT__: JSON.stringify(kit) },
  }).outputFiles[0].contents;
  return { kit, files: new Map<string, Uint8Array>([['offline-print.html', bytes], ['omi-offline-print.js', worker]]) };
}
