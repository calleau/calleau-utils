// Promo bet365 « 10 € en paris personnalisés de cote ≥ 2 » (v7.28.0) : règles de couverture des
// paris perso (BTTS & …, 1X2 & BTTS), mission « Mise totale » (une ou plusieurs fois) et « Paris perso ».
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eng, fixture, site, simultOutcomes } from './helpers.mjs';
import { persoOpts, persoMission } from './scenarios.mjs';

const fx = fixture('bet365-pari-perso-2026-12-12');
const KEY = 'Paris SG vs Paris FC_2026-12-12T16:15';
const principals365 = r => r.bets.filter(b => b.site === 'Bet365' && b.role === 'principal');
const describeBets = r => r.bets.map(b => `${b.site}:${b.legs.map(l => `${l.marketName}|${l.outcomeName}|${l.betType}`).join('+')}`).sort();

describe('promo bet365 en paris perso', () => {
  const results = eng.compute(fx.data, persoOpts(fx));

  it('meilleur résultat : BTTS & Total buts ±4,5 chez bet365 (10 € en deux paris) + Lay BTTS Oui PIWIx', () => {
    const best = results[0];
    assert.deepEqual(describeBets(best), [
      'Bet365:BTTS & Total buts|+4,5|Back', 'Bet365:BTTS & Total buts|-4,5|Back', 'PIWIx:BTTS|Oui|Lay',
    ]);
    assert.deepEqual(principals365(best).map(b => b.stake.toFixed(2)).sort(), ['3.92', '6.08']);
    assert.ok(Math.abs(best.profit - -0.9) < 0.01, `profit ${best.profit}`);
    // Même résultat quelle que soit l'issue (BTTS + plus de 4,5 / BTTS + moins de 4,5 / pas BTTS)
    const nets = simultOutcomes(fx.data, best).map(o => o.net);
    assert.ok(nets.every(n => Math.abs(n - nets[0]) < 0.02), nets.join(' / '));
  });

  it('mission en une ou plusieurs fois : 10 € de paris perso principaux de cote ≥ 2 chez bet365, toujours remplie', () => {
    assert.ok(results.length > 10);
    for (const r of results) {
      const ps = principals365(r);
      assert.ok(Math.abs(ps.reduce((s, b) => s + b.stake, 0) - 10) < 0.01, 'total bet365 ≠ 10 €');
      assert.ok(ps.every(b => b.odds >= 2 && b.legs.every(l => / & /.test(l.marketName))), 'pari principal hors critères');
      assert.ok(r.satisfiedMissions.includes('promo'));
    }
    // Aucun pari seul n'atteint 10 € dans le meilleur résultat : c'est le cumul qui remplit la mission
    assert.ok(principals365(results[0]).every(b => b.stake < 10));
  });

  it('partitions des paris perso : ±x, tranches Oui / Non, 1 / X / 2, MT1 / MT2 / Égalité, DC + issue restante, 1X2 & BTTS', () => {
    const markets = new Set(results.flatMap(r => principals365(r).map(b => b.legs[0].marketName)));
    for (const m of ['BTTS & Total buts', 'BTTS & Nombre de buts', 'BTTS & Total tirs cadrés', 'BTTS & 1X2 MT1', 'BTTS & Mi-temps avec le plus de buts', 'BTTS & DC', '1X2 & BTTS']) {
      assert.ok(markets.has(m), `aucun résultat avec ${m}`);
    }
  });

  it('« Paris perso » : un marché ordinaire de bet365 ne compte pas pour la mission', () => {
    const data = structuredClone(fx.data);
    data[KEY].markets['1X2'] = { 1: { Bet365: 2.3 }, X: { Bet365: 4.6 }, 2: { Bet365: 6.5 } };
    const perso = eng.compute(data, persoOpts(fx));
    assert.ok(perso.every(r => principals365(r).every(b => b.legs.every(l => / & /.test(l.marketName)))));
    const all = eng.compute(data, persoOpts(fx, { sites: { Bet365: site({ missions: [persoMission({ parisPerso: false })] }), Betclic: site(), PIWIx: site() } }));
    assert.ok(all.some(r => principals365(r).some(b => b.legs[0].marketName === '1X2')), 'sans « Paris perso », le 1X2 doit compter');
  });

  it('mise totale non atteinte par les paris qui comptent → mission non remplie', () => {
    const o = persoOpts(fx, { sites: { Bet365: site({ missions: [persoMission({ montant: 25 })] }), Betclic: site(), PIWIx: site() } });
    // Le montant fixe toujours les mises (amountConstraints à 10 €) : 25 € exigés par la mission → aucun résultat
    assert.equal(eng.compute(fx.data, o).length, 0);
  });
});
