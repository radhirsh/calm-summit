// Bundles the preload (Node/CommonJS, sandbox-safe) and the renderer (browser IIFE).
import { build } from 'esbuild';

await build({
  entryPoints: ['src/preload.cjs'],
  bundle: true, platform: 'node', format: 'cjs', target: 'node20',
  external: ['electron'],
  outfile: 'dist/preload.js',
  logLevel: 'warning',
});

await build({
  entryPoints: ['src/renderer/app.js'],
  bundle: true, platform: 'browser', format: 'iife', target: 'chrome120',
  sourcemap: true,
  outfile: 'dist/renderer.js',
  logLevel: 'warning',
});
console.log('built dist/preload.js and dist/renderer.js');
