// Standalone config for the showcase demo (the portfolio's own vite.config.js is untouched).
// Dev:   npx vite --config docs/showcase/vite.config.js
// Build: npx vite build --config docs/showcase/vite.config.js --outDir <somewhere> --emptyOutDir
import { defineConfig } from 'vite';

export default defineConfig({
  root: __dirname,
  server: { port: 5199, fs: { strict: false } },
  build: {
    rollupOptions: {
      input: { demo: __dirname + '/demo.html' },
      output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three-vendor' : undefined) },
    },
  },
});
