import { readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { serveData } from './scripts/serve-data.ts';

// Every trackers/<name>/index.html is its own page; adding a map needs no config change here.
const root = import.meta.dirname;
const maps = readdirSync(resolve(root, 'trackers')).filter(d => existsSync(resolve(root, 'trackers', d, 'index.html')));

export default defineConfig({
  // relative asset URLs, so the build works under any GitHub Pages path
  base: './',
  plugins: [svelte(), serveData(root)],
  resolve: { alias: { $lib: resolve(root, 'src/lib') } },
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        trackers: resolve(root, 'trackers', 'index.html'),
        ...Object.fromEntries(maps.map(m => [m, resolve(root, 'trackers', m, 'index.html')])),
      },
    },
  },
});
