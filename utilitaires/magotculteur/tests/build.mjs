// Bundle du moteur pour les tests (Node ne résout pas les imports TypeScript sans extension).
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
await build({
  entryPoints: [root + 'src/engine.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: root + 'tests/.build/engine.mjs',
  logLevel: 'error',
});
