/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base: './'` makes every asset URL relative, so the same build works at a
// domain root (S3, custom domain) and under a sub-path (GitHub Pages project
// sites such as https://<org>.github.io/<repo>/). The app has no client-side
// routes, so no server rewrites are needed either.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
