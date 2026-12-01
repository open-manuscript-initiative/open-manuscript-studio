import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('./tests/native-recovery/', import.meta.url)),
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('./dist-native-recovery/', import.meta.url)),
    emptyOutDir: true,
  },
});
