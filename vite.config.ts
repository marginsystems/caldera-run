import { startup } from './build/startup.mjs';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [startup()],
  base: './',
  worker: {
    format: 'es',
  },
  server: {
    host: '127.0.0.1',
    port: 5195,
  },
  build: {
    copyPublicDir: false,
    // The bootstrap is inlined into index.html. Resolve its dynamic imports
    // from the same directory both before and after inlining.
    rollupOptions: { output: { entryFileNames: '[name]-[hash].js' } },
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
