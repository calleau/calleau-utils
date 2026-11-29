// Régénère les instantanés (`npm run test:update`) après un changement voulu des résultats.
// Vérifier ensuite le diff des fichiers tests/snapshots/*.json avant de commiter.
import { eng } from './helpers.mjs';
import { scenarios } from './scenarios.mjs';
import { snapshotOf, readSnapshot, writeSnapshot } from './snapshot.mjs';

const only = process.argv.slice(2);
for (const s of scenarios) {
  if (only.length && !only.includes(s.name)) continue;
  const { fx, o } = s.build();
  const t = Date.now();
  const snap = snapshotOf(eng.compute(fx.data, o));
  const prev = readSnapshot(s.name);
  writeSnapshot(s.name, snap);
  const status = !prev ? 'créé' : prev.hash === snap.hash ? 'inchangé' : `modifié (${prev.count} → ${snap.count} résultats)`;
  console.log(`${s.name.padEnd(22)} ${String(snap.count).padStart(6)} résultats, ${Date.now() - t} ms : ${status}`);
}
