// Instantané d'un calcul : nombre de résultats, empreinte de tous les résultats (signatures triées)
// et les 10 meilleurs en clair, pour voir ce qui a changé.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signature } from './helpers.mjs';

const dir = fileURLToPath(new URL('./snapshots/', import.meta.url));
const file = name => dir + name + '.json';

export function snapshotOf(results) {
  const sigs = results.map(signature).sort();
  const h = createHash('sha256');
  for (const s of sigs) h.update(s + '\n');
  return {
    count: results.length,
    hash: h.digest('hex'),
    top: results.slice(0, 10).map(signature),
  };
}

export const readSnapshot = name => existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : null;

export function writeSnapshot(name, snap) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file(name), JSON.stringify(snap, null, 2) + '\n');
}
