import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { localTypesetter } from './local-typesetter/build.ts';

const tauriDevHost = process.env.TAURI_DEV_HOST;
process.env.VITE_DEPENDENCY_DIGEST = createHash('sha256').update(readFileSync(new URL('./package-lock.json', import.meta.url))).digest('hex');

const androidConfig = JSON.parse(
  readFileSync(new URL('./src-tauri/tauri.android.conf.json', import.meta.url), 'utf8'),
) as { bundle?: { android?: { versionCode?: number } } };
const androidVersionCode = androidConfig.bundle?.android?.versionCode;
if (
  typeof androidVersionCode === 'number'
  && Number.isSafeInteger(androidVersionCode)
  && androidVersionCode > 0
) {
  process.env.VITE_ANDROID_VERSION_CODE = String(androidVersionCode);
}

const packageMetadata = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version?: string };

function nonEmpty(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

function gitValue(args: string[]): string | undefined {
  try {
    return nonEmpty(
      execFileSync('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return undefined;
  }
}

// GitHub Actions remains the canonical source for release build numbers. When
// the web application is built manually on the production server, fall back to
// the repository's monotonically increasing commit count so the footer never
// loses the number after "Build #".
process.env.VITE_APP_VERSION =
  nonEmpty(process.env.VITE_APP_VERSION) ?? packageMetadata.version ?? 'dev';
process.env.VITE_BUILD_NUMBER =
  nonEmpty(process.env.VITE_BUILD_NUMBER) ??
  nonEmpty(process.env.GITHUB_RUN_NUMBER) ??
  gitValue(['rev-list', '--count', 'HEAD']) ??
  '0';
process.env.VITE_COMMIT_SHA =
  nonEmpty(process.env.VITE_COMMIT_SHA) ??
  nonEmpty(process.env.GITHUB_SHA)?.slice(0, 7) ??
  gitValue(['rev-parse', '--short=7', 'HEAD']) ??
  '-';
process.env.VITE_BUILD_DATE =
  nonEmpty(process.env.VITE_BUILD_DATE) ??
  (process.env.GITHUB_ACTIONS ? new Date().toISOString() : '-');

export default defineConfig({
  plugins: [react(), localTypesetter()],
  // Discover the vector, code checking and execution worker dependencies
  // before an editing session so first use cannot trigger a dev-server reload
  // and discard an unapplied draft.
  optimizeDeps: { include: [
    'opentype.js', 'paper/dist/paper-core.js', 'clipper-lib', '@babel/parser', 'luaparse', 'sqlite3-parser',
    '@bjorn3/browser_wasi_shim', 'quickjs-wasi', 'quickjs-emscripten-core', 'node-diff3',
    '@jitl/quickjs-wasmfile-release-asyncify/ffi', '@jitl/quickjs-wasmfile-release-asyncify/emscripten-module',
    '@wasm-fmt/clang-format/web', '@wasm-fmt/gofmt/web', '@wasm-fmt/shfmt/web',
    '@johnnymorganz/stylua/web', '@prettier/plugin-php/standalone', 'sql-formatter',
    '@astral-sh/ruff-wasm-web', 'prettier/standalone', 'prettier/plugins/postcss', 'prettier/plugins/html',
    'prettier/plugins/markdown', 'prettier/plugins/yaml', 'prettier/plugins/estree', 'prettier/plugins/typescript',
    'prettier/plugins/babel', 'sucrase', 'typescript', '@codemirror/streamparser',
    '@lezer/python', '@lezer/json', '@lezer/xml', '@lezer/html', '@lezer/css', '@lezer/php',
    '@lezer/cpp', '@lezer/java', '@lezer/go', '@lezer/rust', '@lezer/yaml',
  ] },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: tauriDevHost || true,
    proxy: tauriDevHost
      ? {
          '/api': {
            target: 'https://studio.openmanuscript.org',
            changeOrigin: true,
            secure: true,
          },
        }
      : undefined,
    watch: {
      ignored: [
        '**/src-tauri/target/**',
        '**/src-tauri/gen/**',
      ],
    },
    hmr: tauriDevHost
      ? {
          protocol: 'ws',
          host: tauriDevHost,
          port: 5174,
        }
      : undefined,
  },
});
