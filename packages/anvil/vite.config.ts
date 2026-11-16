import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  base: './',
  resolve: {
    alias: {
      'anvil-core/styles.css': fileURLToPath(
        new URL('../anvil-core/src/styles.css', import.meta.url),
      ),
      'anvil-core': fileURLToPath(new URL('../anvil-core/src/index.ts', import.meta.url)),
    },
  },
});
