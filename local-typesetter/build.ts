import { buildSync } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { buildOfflinePrint } from './offline-build.ts';

/** Shared build entry for the embedded worker and isolated native candidates. */
export function buildWorkstationModule(): Uint8Array {
  const workstation = buildSync({
    entryPoints: [fileURLToPath(new URL('../server/src/workers/workstationPdf.ts', import.meta.url))],
    outfile: 'workstation.mjs', platform: 'node', format: 'esm', target: 'node24', bundle: true, write: false,
    external: ['libxml2-wasm', '@jats4r/dtds'],
  });
  return workstation.outputFiles[0].contents;
}

// Build a standalone, script-hash-restricted viewer from exactly the same files
// as the installed app. No manuscript data or Studio code enters this document.
function offlineViewer(template: string, script: string) {
  const scriptTag = '<script defer src="./viewer.js"></script>';
  if (!template.includes(scriptTag) || !template.includes("script-src 'self'") ||
      !template.includes('</body>') || /<\/script/i.test(script)) {
    throw new Error('Invalid standalone typesetter template or script.');
  }
  const hash = createHash('sha256').update(script).digest('base64');
  const html = template.replace("script-src 'self'", `script-src 'sha256-${hash}'`)
    .replace(scriptTag, '')
    .replace('</body>', () => `<script>${script}</script></body>`);
  const bytes = Buffer.from(html);
  if (bytes.length > 2 * 1024 * 1024) throw new Error('Standalone typesetter exceeds its size budget.');
  const digest = createHash('sha256').update(bytes).digest('hex');
  return { bytes, digest, hash, name: `viewer-${digest}.html` };
}

// Ship the isolated viewer as standalone static files in both web and native builds.
export function localTypesetter(): Plugin {
  const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));
  const folder = 'local-typesetter/';
  const template = readFileSync(local('index.html'), 'utf8');
  const result = buildSync({ entryPoints: [local('viewer.js')], outfile: 'viewer.js', write: false,
    bundle: true, format: 'iife', minify: true, sourcemap: 'external', target: 'es2022' });
  const viewer = offlineViewer(template, result.outputFiles.find(file => file.path.endsWith('viewer.js'))!.text);
  const offline = buildOfflinePrint(viewer.bytes.toString(), viewer.hash);
  let assets: Map<string, Uint8Array>;
  function files() {
    if (assets) return assets;
    assets = new Map(['index.html', 'LICENSE', 'viewer.js.txt', 'build.ts.txt', 'workstation.md', 'workstation.package.json', 'source.html'].map(name =>
      [name, readFileSync(local(name.endsWith('.txt') ? name.slice(0, -4) : name))]));
    assets.set(viewer.name, viewer.bytes);
    for (const file of result.outputFiles) assets.set(file.path.split(/[\\/]/).pop()!, file.contents);
    assets.set('workstation.mjs', buildWorkstationModule());
    return assets;
  }
  return {
    name: 'local-publication-typesetter',
    config() {
      return { define: { __OMI_PRINT_KIT__: JSON.stringify(offline.kit), __OMI_LOCAL_VIEWER__: JSON.stringify({
        name: viewer.name, digest: viewer.digest, size: viewer.bytes.length,
      }) } };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.slice(1) ?? '';
        const file = offline.files.get(name);
        if (!file) return next();
        res.setHeader('Content-Type', name.endsWith('.html') ? 'text/html' : 'text/javascript');
        res.end(Buffer.from(file));
      });
      server.middlewares.use('/' + folder.slice(0, -1), (req, res, next) => {
        const name = req.url?.split('?')[0]?.slice(1) ?? '';
        const file = files().get(name);
        if (!file) return next();
        res.setHeader('Content-Type', name.endsWith('.html') ? 'text/html' :
          name === 'viewer.js' ? 'text/javascript' : 'text/plain');
        res.end(Buffer.from(file));
      });
    },
    generateBundle() {
      for (const [fileName, source] of offline.files) this.emitFile({ type: 'asset', fileName, source });
      for (const [name, source] of files()) this.emitFile({ type: 'asset', fileName: folder + name, source });
    },
  };
}
