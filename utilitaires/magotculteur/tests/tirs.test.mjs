// Football, marchés de tirs (v7.35.0) : « qui fera le plus de tirs » (1X2 Tirs, 1X2 Tirs cadrés, 3 issues)
// et totaux de tirs (règle générique des Total …). Noms donnés par Betxtractor-3000 ≥ 0.65.0.
// Cotes relevées le 27/12/2026 (Crystal Palace – Arsenal, Premier League), règles de couverture actuelles.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eng, fixture, opts, site, simultOutcomes } from './helpers.mjs';

const coverageRules = JSON.parse(readFileSync(new URL('../../../assets/coverage-rules.json', import.meta.url), 'utf8'));
const KEY = 'Crystal Palace vs Arsenal_2026-12-27T19:00';
const event = markets => ({ [KEY]: {
  nom_event: 'Crystal Palace vs Arsenal', type: 'event', sport: 'Foot', dateTime: '2026-12-27T19:00:00.000Z',
  competition: 'Premier League', opponents: { 1: 'Crystal Palace', 2: 'Arsenal' }, markets,
} });
const run = (data, over) => eng.compute(data, opts({ coverageRules, seqTiming: fixture('vbet-piwix-2026-11-13').seqTiming }, { allowedNLegs: [1], allowSeq: false, ...over }));
const legsOf = r => r.bets.map(b => `${b.site}:${b.betType}:${b.legs[0].marketName}|${b.legs[0].outcomeName}`).sort();

describe('football : tirs', () => {
  it('freebet Winamax sur l\'outsider et le nul, couverture Betclic du favori : 86,9 % de conversion', () => {
    const data = event({ '1X2 Tirs': {
      1: { Winamax: 13, Betclic: 4.75 }, X: { Winamax: 26, Betclic: 20 }, 2: { Winamax: 1.02, Betclic: 1.12 },
    } });
    const results = run(data, { betType: 'fb', amountMode: 'mise_totale', amount: 50, sites: { Winamax: site({ freebetAmount: 50, freebetPriority: 1 }), Betclic: site() } });
    assert.ok(results.length > 0, 'aucun résultat');
    const best = results.reduce((a, b) => (b.profit > a.profit ? b : a));
    assert.deepEqual(legsOf(best), ['Betclic:cash:1X2 Tirs|2', 'Winamax:fb:1X2 Tirs|1', 'Winamax:fb:1X2 Tirs|X']);
    assert.ok(Math.abs(best.profit - 43.43) < 0.05, `profit ${best.profit}`);
    for (const o of simultOutcomes(data, best)) assert.ok(Math.abs(o.net - best.profit) < 0.02, `${o.net} ≠ ${best.profit}`);
  });

  it('tirs et tirs cadrés ne se couvrent jamais entre eux', () => {
    const data = event({
      '1X2 Tirs': { 1: { Winamax: 13 }, X: { Winamax: 26 } },
      '1X2 Tirs cadrés': { 1: { Winamax: 6 }, X: { Winamax: 11 }, 2: { Betclic: 1.15, Unibet: 1.2 } },
      'Total tirs': { '+27,5': { Winamax: 1.9 } },
      'Total tirs cadrés': { '-27,5': { Betclic: 1.9 } },
    });
    const results = run(data, { sites: { Winamax: site(), Betclic: site(), Unibet: site() } });
    assert.ok(results.length > 0, 'aucun résultat');
    for (const r of results) assert.deepEqual([...new Set(r.bets.map(b => b.legs[0].marketName))], ['1X2 Tirs cadrés'], legsOf(r).join(' / '));
  });

  it('totaux de tirs, du match et d\'une équipe : + et - de la même ligne', () => {
    for (const market of ['Total tirs', 'Total tirs cadrés', 'Total tirs équipe 1', 'Total tirs cadrés équipe 2']) {
      const data = event({ [market]: { '+8,5': { Unibet: 1.5 }, '-8,5': { Betclic: 2.1 }, '-9,5': { Betclic: 1.52 } } });
      const results = run(data, { sites: { Betclic: site(), Unibet: site() } });
      assert.ok(results.length > 0, market);
      for (const r of results) assert.deepEqual(legsOf(r).map(l => l.split('|')[1]).sort(), ['+8,5', '-8,5'], market);
    }
  });
});
