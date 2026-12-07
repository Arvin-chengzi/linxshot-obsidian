// Builds main.js and styles.css, the files Obsidian loads with manifest.json.
import { rename } from 'node:fs/promises';
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'chrome120',
  external: ['obsidian'],
  outfile: 'main.js',
  logLevel: 'info',
});
// esbuild names the bundled CSS after the script; Obsidian reads styles.css.
await rename('main.css', 'styles.css');
