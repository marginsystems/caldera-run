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
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
