import { defineConfig } from 'vite'; import { svelte } from '@sveltejs/vite-plugin-svelte'; import path from 'node:path';
export default defineConfig({ root: import.meta.dirname, plugins: [svelte()], resolve: { alias: { core: path.resolve(import.meta.dirname, '../core') } },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, rollupOptions: { input: { main: path.resolve(import.meta.dirname, 'index.html'), see: path.resolve(import.meta.dirname, 'what-we-see.html') } } },
  server: { port: 5173, fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://127.0.0.1:8804', ws: true } } } });
