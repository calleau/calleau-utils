// Bundle du moteur pour les tests (Node ne résout pas les imports TypeScript sans extension).
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
await build({
  entryPoints: [root + 'src/engine.ts', root + 'src/links.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outdir: root + 'tests/.build',
  outExtension: { '.js': '.mjs' },
  logLevel: 'error',
});
