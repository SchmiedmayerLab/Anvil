import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    lib: { entry: 'src/browser.ts', formats: ['es'], fileName: 'index', cssFileName: 'styles' },
    emptyOutDir: false,
    rollupOptions: { external: ['react', 'react-dom', 'react/jsx-runtime'] },
  },
});
