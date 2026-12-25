// Child process only. Keep the original file URLs and native dynamic imports.
// Bundling would lose the importing directory and remove unreferenced modules.
import { registerHooks, createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const root = pathToFileURL(process.cwd() + '/').href;
const jsx = createRequire(import.meta.url);
registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.startsWith(root)) {
      if (name.startsWith('./') || name.startsWith('../')) {
        const path = new URL(name, context.parentURL);
        if (path.href.startsWith(root) && !existsSync(path)) {
          for (const ext of ['.js', '.ts', '.jsx', '.tsx', '/index.js', '/index.ts']) {
            const url = new URL(path.href + ext);
            if (existsSync(url)) return { url: url.href, shortCircuit: true };
          }
        }
      }
      if (/^react(?:-dom)?(?:\/|$)/.test(name)) {
        return { url: pathToFileURL(jsx.resolve(name)).href, shortCircuit: true };
      }
    }
    return next(name, context);
  },
  load(url, context, next) {
    const ext = /\.([mc]?[jt]s|[jt]sx)$/i.exec(url)?.[1];
    if (!url.startsWith(root) || !ext) return next(url, context);
    const loader = ext.replace(/^[mc]/, '');
    const { code } = transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      loader, jsx: 'automatic', target: 'node24', sourcefile: fileURLToPath(url),
    });
    const common = ext.startsWith('c') || !ext.startsWith('m') && !/\b(?:import\s+|export\s+|await\b|import\.meta)/.test(code);
    return { format: common ? 'commonjs' : 'module', source: code, shortCircuit: true };
  },
});
