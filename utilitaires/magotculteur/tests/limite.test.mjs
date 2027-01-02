// `limit` de compute() (v7.36.0, API) : le moteur abandonne plus tôt ce qui n'entre pas dans les
// `limit` meilleurs résultats ; ceux-ci ne doivent pas changer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { eng, fixture, opts, site, mission } from './helpers.mjs';

const fx = fixture('deux-bookmakers');
const profits = (rs, n) => rs.slice(0, n).map(r => r.profit.toFixed(6));

const CASES = {
  'Cash Miser': { sites: { Unibet: site({ missions: [mission()] }), Autre: site() } },
  'Cash Perdre, garanti et ou remboursé': {
    cashObjective: 'perdre',
    sites: { Unibet: site({ missions: [mission({ objectif: 'perdre', coteMin: 1.5 })] }), Autre: site() },
  },
  'Cash sans mission': { sites: { Unibet: site(), Autre: site() } },
  Freebet: { betType: 'fb', amountMode: 'mise_totale', sites: { Unibet: site({ freebetAmount: 10, freebetPriority: 1 }), Autre: site() } },
};

for (const [name, over] of Object.entries(CASES)) {
  test(`limit : mêmes meilleurs résultats (${name})`, () => {
    const o = opts(fx, { ...over, allowAsymLight: true });
    const full = eng.compute(fx.data, o);
    for (const limit of [1, 20, 200]) {
      const cut = eng.compute(fx.data, o, undefined, undefined, limit);
      assert.ok(full.length > limit, 'assez de résultats pour que la limite serve');
      assert.deepEqual(profits(cut, limit), profits(full, limit), `limit ${limit}`);
    }
  });
}
