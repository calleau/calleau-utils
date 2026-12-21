// Liens calc-couverture : ligne « Fixe » sur le pari dont le montant est imposé (v7.33.1).
import { it } from 'node:test';
import assert from 'node:assert/strict';
import LZString from 'lz-string';
import { eng, fixture } from './helpers.mjs';
import { scenarios } from './scenarios.mjs';

const { buildCalcCouvUrl } = await import(new URL('./.build/links.mjs', import.meta.url).href);
const near = (a, b) => Math.abs(a - b) < 0.006;
const num = s => Number(s.replace(',', '.'));

function decode(r, data, o) {
  const url = buildCalcCouvUrl(r, { ...o, data, sitesInfo: null, baseUrl: '' });
  return JSON.parse(LZString.decompressFromEncodedURIComponent(url.split('?s=')[1])).c[0];
}
// Ligne fixe : { total } ou { stakes, sites } de l'issue fixe.
function fixedLine(c) {
  const fixed = c.i.filter(i => i.f);
  assert.equal(fixed.length + (c.t?.f ? 1 : 0), 1, 'une seule ligne fixe');
  return fixed.length ? { stakes: fixed[0].dt.map(d => num(d.s)), sites: fixed[0].dt.map(d => d.w) } : { total: num(c.t.s) };
}
const bet = (site, outcomeName, odds, stake, role = 'principal', over = {}) =>
  ({ site, odds, stake, role, betType: 'cash', legs: [{ eventKey: 'm', marketName: '1X2', outcomeName, betType: 'Back' }], ...over });
const res = bets => ({ timing: 'simult', nMatches: 1, eventKeys: ['m'], bets });
const line = (bets, o) => fixedLine(decode(res(bets), {}, o));
const min = (amount, site) => ({ mode: 'mise_min_par_pari', amount, site });

it('mise min. : le pari de la mission au minimum, pas le premier', () => {
  const bets = [bet('A', '1', 2, 15), bet('A', 'X', 3, 10), bet('B', '2', 6, 5, 'cover')];
  assert.deepEqual(line(bets, { amountMode: 'mise_min_par_pari', amount: 10, amountConstraints: [min(10, 'A')] }), { stakes: [10], sites: ['A'] });
});

it('deux missions : celle qui a fixé les mises', () => {
  const bets = [bet('A', '1', 2, 15), bet('B', 'X', 3, 20), bet('C', '2', 6, 5, 'cover')];
  assert.deepEqual(line(bets, { amountMode: 'mise_min_par_pari', amount: 20, amountConstraints: [min(5, 'A'), min(20, 'B')] }), { stakes: [20], sites: ['B'] });
});

it('mise totale : le pari du site avec des couvertures, le Total sans couverture', () => {
  const o = { amountMode: 'mise_totale', amount: 10 };
  assert.deepEqual(line([bet('B', '1', 2, 15, 'cover'), bet('A', 'X', 3, 10)], o), { stakes: [10], sites: ['A'] });
  assert.deepEqual(line([bet('A', '1', 2, 6), bet('A', '2', 3, 4)], o), { total: 10 });
});

it('freebet : le freebet, jamais le Total', () => {
  const bets = [bet('B', '1', 2, 15, 'cover'), bet('A', 'X', 3, 10, 'principal', { betType: 'fb' })];
  assert.deepEqual(line(bets, { amountMode: 'mise_totale', amount: 10 }), { stakes: [10], sites: ['A'] });
});

// Résultats réels du moteur : en Cash simultané sans boost, la ligne fixe porte le montant demandé.
for (const name of ['cash-miser', 'cash-gagner', 'cash-perdre']) {
  it(`moteur, ${name} : la ligne fixe vaut le montant de la mission`, () => {
    const sc = scenarios.find(s => s.name === name);
    const fx = fixture(sc.fixture);
    const o = { ...sc.opts(fx), allowedNLegs: [1], allowSeq: false };
    const results = eng.compute(fx.data, o);
    assert.ok(results.length > 0);
    for (const r of results) {
      const l = fixedLine(decode(r, fx.data, o));
      assert.ok(l.stakes?.some(s => near(s, o.amount)), JSON.stringify(l));
    }
  });
}
