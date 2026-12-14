// Basket, Vainqueur & Total points (v7.29.0) : marché tout fait (Betclic, Unibet, Winamax, Betify)
// et sa version MyCombi Betclic (Combi_Vainqueur & Total points, Betxtractor-3000 ≥ 0.58.0).
// Cotes relevées le 14/12/2026 (Charlotte Hornets – Toronto Raptors, NBA), règles de couverture
// actuelles (assets/coverage-rules.json). Mission Betclic : gagner un MyCombi de cote ≥ 3, 5 € min.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eng, fixture, opts, site, mission, simultOutcomes } from './helpers.mjs';

const coverageRules = JSON.parse(readFileSync(new URL('../../../assets/coverage-rules.json', import.meta.url), 'utf8'));
const KEY = 'Charlotte Hornets vs Toronto Raptors_2026-12-15T00:00';
const C = 0.03;
const px = (back, lay) => ({
  Back: { odds: back, odds_net: Math.round((1 + (back - 1) * (1 - C)) * 1000) / 1000 },
  Lay: { odds: lay, odds_net: Math.round((1 + (lay - 1) * (1 - C)) * 1000) / 1000 },
});
const data = {
  [KEY]: {
    nom_event: 'Charlotte Hornets vs Toronto Raptors', type: 'event', sport: 'Basket',
    dateTime: '2026-12-15T00:00:00.000Z', competition: 'NBA',
    opponents: { 1: 'Charlotte Hornets', 2: 'Toronto Raptors' },
    markets: {
      12: {
        1: { Betclic: 1.91, Unibet: 1.87, Winamax: 1.88, Betify: 1.83, PMU: 1.8, PIWIx: px(1.99, 2.02) },
        2: { Betclic: 1.86, Unibet: 1.84, Winamax: 1.88, Betify: 1.81, PMU: 1.84, PIWIx: px(1.99, 2.02) },
      },
      'Combi_Vainqueur & Total points': {
        '1 & +209,5': { Betclic: 3.08 }, '1 & -209,5': { Betclic: 3.48 },
        '1 & +210,5': { Betclic: 3.15 }, '1 & -210,5': { Betclic: 3.35 },
        '2 & +210,5': { Betclic: 3.17 }, '2 & -210,5': { Betclic: 3.22 },
      },
      'Vainqueur & Total points': {
        '1 & +210,5': { Betclic: 3.23, Unibet: 3.05, Winamax: 3, Betify: 3.5 },
        '1 & -210,5': { Betclic: 3.35, Unibet: 3.15, Winamax: 3.1, Betify: 3.8 },
        '2 & +210,5': { Betclic: 3.21, Unibet: 3, Winamax: 3, Betify: 3.4 },
        '2 & -210,5': { Betclic: 3.33, Unibet: 3.1, Winamax: 3.1, Betify: 3.5 },
      },
    },
  },
};
const fx = { data, coverageRules, seqTiming: fixture('vbet-piwix-2026-11-13').seqTiming };
const sites = (betclicMission = {}) => ({
  Betclic: site({ missions: [mission({ id: 'mycombi', montant: 5, objectif: 'gagner', coteMin: 3, parisPerso: true, ...betclicMission })] }),
  Unibet: site(), Winamax: site(), Betify: site(), PMU: site(), PIWIx: site(),
});
const run = (over = {}) => eng.compute(data, opts(fx, { allowedNLegs: [1], allowSeq: false, amount: 5, cashObjective: 'gagner', sites: sites(), ...over }));
const principal = r => r.bets.find(b => b.site === 'Betclic' && b.role === 'principal');
const legsOf = r => r.bets.map(b => `${b.site}:${b.legs[0].marketName}|${b.legs[0].outcomeName}|${b.legs[0].betType}`).sort();

describe('basket : Vainqueur & Total points', () => {
  const results = run();

  it('le MyCombi Betclic se couvre par 3 issues (A & l\'autre côté du total, B vainqueur) ou par les 4 combinaisons', () => {
    assert.ok(results.length > 0, 'aucun résultat');
    const sizes = new Set(results.map(r => r.bets.length));
    assert.ok(sizes.has(3), 'aucune couverture à 3 paris');
    assert.ok(sizes.has(4), 'aucune couverture à 4 paris');
    // Exemple : MyCombi 1 & -210,5 + 1 & +210,5 (tout fait, Betify) + 2 vainqueur (Back PIWIx ou Lay 1)
    const three = results.find(r => r.bets.length === 3 && principal(r)?.legs[0].outcomeName === '1 & -210,5'
      && r.bets.some(b => b.site === 'Betify' && b.legs[0].outcomeName === '1 & +210,5'));
    assert.ok(three, 'pas de couverture MyCombi 1 & -210,5 + Betify 1 & +210,5 + vainqueur 2');
    assert.ok(three.bets.some(b => b.legs[0].marketName === '12'), legsOf(three).join(' / '));
  });

  it('mission « gagner un MyCombi de cote ≥ 3, 5 € » : le pari Betclic est toujours un Combi_ de cote ≥ 3', () => {
    for (const r of results) {
      const p = principal(r);
      assert.ok(p, `résultat sans pari principal Betclic : ${legsOf(r).join(' / ')}`);
      assert.equal(p.legs[0].marketName, 'Combi_Vainqueur & Total points', legsOf(r).join(' / '));
      assert.ok(p.odds >= 3);
      assert.ok(p.stake >= 5 - 0.01);
    }
  });

  it('le marché tout fait de Betclic ne compte pas comme pari perso (ce n\'est pas un MyCombi)', () => {
    assert.equal(eng.isPersoMarket('Vainqueur & Total points'), false);
    assert.equal(eng.isPersoMarket('Combi_Vainqueur & Total points'), true);
    assert.equal(eng.isPersoMarket('BTTS & Total buts'), true);
    // Sans « Paris perso », le tout fait de Betclic peut être le pari de la mission
    const all = run({ sites: sites({ parisPerso: false }) });
    assert.ok(all.some(r => principal(r)?.legs[0].marketName === 'Vainqueur & Total points'));
  });

  it('objectif Gagner : 0 € quand seule une couverture gagne, la perte du résultat quand un MyCombi gagne', () => {
    for (const r of results) {
      for (const o of simultOutcomes(data, r)) {
        const missionWon = o.bets.some(b => b.site === 'Betclic' && b.role === 'principal');
        if (missionWon) assert.ok(Math.abs(o.net - r.profit) < 0.02, `${o.net} ≠ ${r.profit} : ${legsOf(r).join(' / ')}`);
        else assert.ok(Math.abs(o.net) < 0.02, `${o.net} : ${legsOf(r).join(' / ')}`);
      }
    }
  });

  it('meilleur résultat : deux MyCombi Hornets & ±209,5 (cote ≥ 3 tous les deux) + Back Raptors sur PIWIx', () => {
    assert.deepEqual(legsOf(results[0]), [
      'Betclic:Combi_Vainqueur & Total points|1 & +209,5|Back',
      'Betclic:Combi_Vainqueur & Total points|1 & -209,5|Back',
      'PIWIx:12|2|Back',
    ]);
    assert.ok(Math.abs(results[0].profit - -4.34) < 0.01, `profit ${results[0].profit}`);
  });
});
