import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Self-contained Node ESM artifact, separate from the browser and server tsc
// outputs. No browser polyfills or runtime TypeScript loader.
export default defineConfig({
  publicDir: false,
  build: {
    target: 'node24',
    ssr: resolve('src/services/publicationBaselineSemanticValidation.ts'),
    outDir: 'server/dist/publication-validator',
    emptyOutDir: true,
    minify: false,
    sourcemap: true,
    rollupOptions: {
      output: { entryFileNames: 'validator.mjs', inlineDynamicImports: true },
    },
  },
  ssr: { noExternal: true },
});
