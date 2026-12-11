import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/** Shared build entry for the embedded worker and isolated native candidates. */
export function buildWorkstationModule(): Uint8Array {
  const workstation = buildSync({
    entryPoints: [fileURLToPath(new URL('../server/src/workers/workstationPdf.ts', import.meta.url))],
    outfile: 'workstation.mjs', platform: 'node', format: 'esm', target: 'node24', bundle: true, write: false,
    external: ['libxml2-wasm', '@jats4r/dtds'],
  });
  return workstation.outputFiles[0].contents;
}

// Ship the isolated viewer as standalone static files in both web and native builds.
export function localTypesetter(): Plugin {
  const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));
  const folder = 'local-typesetter/';
  let assets: Map<string, Uint8Array>;
  function files() {
    if (assets) return assets;
    assets = new Map(['index.html', 'LICENSE', 'viewer.js.txt', 'build.ts.txt', 'workstation.md', 'workstation.package.json', 'source.html'].map(name =>
      [name, readFileSync(local(name.endsWith('.txt') ? name.slice(0, -4) : name))]));
    const result = buildSync({ entryPoints: [local('viewer.js')], outfile: 'viewer.js', write: false,
      bundle: true, format: 'iife', minify: true, sourcemap: 'external', target: 'es2022' });
    for (const file of result.outputFiles) assets.set(file.path.split(/[\\/]/).pop()!, file.contents);
    assets.set('workstation.mjs', buildWorkstationModule());
    return assets;
  }
  return {
    name: 'local-publication-typesetter',
    configureServer(server) {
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
      for (const [name, source] of files()) this.emitFile({ type: 'asset', fileName: folder + name, source });
    },
  };
}
