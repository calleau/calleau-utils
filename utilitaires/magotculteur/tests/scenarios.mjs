// Scénarios des tests du moteur : chacun = cotes figées + réglages. Partagés par engine.test.mjs
// (invariants + instantanés) et update-snapshots.mjs (régénération des instantanés).
import { fixture, opts, site, mission } from './helpers.mjs';

const vp = 'vbet-piwix-2026-11-13';   // VBET (bookmaker) + PIWIx (exchange, Lay)
const dk = 'deux-bookmakers';         // Unibet + « Autre » fictif
const mc = 'missions-croisees';       // un match, Betclic + Unibet + PIWIx
const bt = 'betclic-top14-2026-12-05'; // Betclic seul, Top 14 (rugby, nuls à 22 et plus)
const pp = 'bet365-pari-perso-2026-12-12'; // paris perso bet365 (BTTS & …) + BTTS Betclic / PIWIx

// Promo bet365 (v7.28.0) : 10 € en paris perso de cote ≥ 2, en une ou plusieurs fois.
export const persoMission = (over = {}) => mission({ id: 'promo', montantMode: 'mise_totale', montant: 10, coteMin: 2, parisPerso: true, ...over });
export const persoOpts = (fx, over = {}) => opts(fx, {
  allowedNLegs: [1], allowSeq: false, amountMode: 'mise_totale', amount: 10,
  amountConstraints: [{ mode: 'mise_totale', amount: 10, site: 'Bet365' }],
  sites: { Bet365: site({ missions: [persoMission()] }), Betclic: site(), PIWIx: site() },
  ...over,
});

// Missions Gagner, mise min. 5 € : Betclic à 2,5, Unibet à 3 (exemple du 29/11/2026).
const crossSites = (unibet = true) => ({
  Betclic: site({ missions: [mission({ id: 'b', montant: 5, objectif: 'gagner', coteMin: 2.5 })] }),
  Unibet: site({ missions: unibet ? [mission({ id: 'u', montant: 5, objectif: 'gagner', coteMin: 3 })] : [] }),
  PIWIx: site(),
});

export const scenarios = [
  {
    name: 'fb-p1-vbet', fixture: vp,
    doc: 'Freebet 10 € VBET en priorité 1, simples et combinés de 2-3, simultané + séquentiel',
    opts: fx => opts(fx, { betType: 'fb', allowedNLegs: [1, 2, 3], sites: { PIWIx: site(), VBET: site({ freebetAmount: 10, freebetPriority: 1 }) } }),
  },
  {
    name: 'fb-asym', fixture: vp,
    doc: 'Freebet, combinés de 2, symétrique + asym. léger + asymétrique',
    opts: fx => opts(fx, { betType: 'fb', allowedNLegs: [2], allowSeq: false, allowAsym: true, allowAsymLight: true, sites: { PIWIx: site(), VBET: site({ freebetAmount: 10, freebetPriority: 1 }) } }),
  },
  {
    name: 'cash-asym', fixture: vp,
    doc: 'Cash, profit net min. 5 €, cote min. 1,3, combinés de 2, symétrique + asym. léger + asymétrique',
    opts: fx => opts(fx, { allowedNLegs: [2], allowSeq: false, allowAsym: true, allowAsymLight: true, amountMode: 'profit_net_min', amount: 5, coteMin: 1.3, sites: { PIWIx: site(), VBET: site({ missions: [mission()] }) } }),
  },
  ...['miser', 'gagner', 'perdre'].map(obj => ({
    name: `cash-${obj}`, fixture: vp,
    doc: `Cash « ${obj} », mission VBET mise min. 10 €, simples et combinés de 2-3`,
    opts: fx => opts(fx, { cashObjective: obj, allowedNLegs: [1, 2, 3], sites: { PIWIx: site(), VBET: site({ missions: [mission({ objectif: obj })] }) } }),
  })),
  {
    name: 'cash-boost', fixture: vp,
    doc: 'Cash, boost de 20 % sur VBET',
    opts: fx => opts(fx, { allowedNLegs: [1, 2], boostPct: 20, boostSite: 'VBET', sites: { PIWIx: site(), VBET: site({ missions: [mission()] }) } }),
  },
  {
    name: 'cash-filtres', fixture: vp,
    doc: 'Cash, cote min. 1,5, cote min. par sélection 1,3, cote max. 8, mission sur combinés de 2+',
    opts: fx => opts(fx, { allowedNLegs: [2, 3], coteMin: 1.5, coteMinParSelection: 1.3, coteMax: 8, sites: { PIWIx: site(), VBET: site({ missions: [mission({ nbCombinesMin: 2 })] }) } }),
  },
  {
    name: 'cash-sans-mission', fixture: vp,
    doc: 'Cash sans mission ni site obligatoire',
    opts: fx => opts(fx, { allowedNLegs: [1, 2], sites: { PIWIx: site(), VBET: site() } }),
  },
  {
    name: 'cash-avance', fixture: dk,
    doc: 'Cash, mode avancé : deux contraintes de montant (mise min. Unibet, profit net min. Autre)',
    opts: fx => opts(fx, {
      allowedNLegs: [1, 2],
      amountConstraints: [{ mode: 'mise_min_par_pari', amount: 10 }, { mode: 'profit_net_min', amount: 5, site: 'Autre' }],
      sites: { Unibet: site({ missions: [mission()] }), Autre: site({ missions: [mission({ id: 'm2', importance: 'optionnelle', montantMode: 'profit_net_min', montant: 5 })] }) },
    }),
  },
  {
    name: 'fb-deux-p1', fixture: dk,
    doc: 'Freebet, deux sites en priorité 1 (Unibet 10 €, Autre 15 €) : programme linéaire',
    opts: fx => opts(fx, { betType: 'fb', allowedNLegs: [1, 2], sites: { Unibet: site({ freebetAmount: 10, freebetPriority: 1 }), Autre: site({ freebetAmount: 15, freebetPriority: 1 }) } }),
  },
  {
    name: 'fb-p2', fixture: dk,
    doc: 'Freebet Unibet en priorité 1, Autre en priorité 2 (pour compléter)',
    opts: fx => opts(fx, { betType: 'fb', allowedNLegs: [1, 2], sites: { Unibet: site({ freebetAmount: 10, freebetPriority: 1 }), Autre: site({ freebetAmount: 5, freebetPriority: 2 }) } }),
  },
  {
    name: 'cash-deux-bookmakers', fixture: dk,
    // Combinés de 2 seulement : à 3, deux bookmakers donnent des millions de variantes.
    doc: 'Cash, mission Unibet, combinés de 2 entre deux bookmakers (uni + multi)',
    opts: fx => opts(fx, { allowedNLegs: [2], sites: { Unibet: site({ missions: [mission({ nbCombinesMin: 2 })] }), Autre: site() } }),
  },
  {
    name: 'cash-deux-missions', fixture: mc,
    doc: 'Cash « gagner », missions Betclic (cote 2,5) et Unibet (cote 3) sur un même match : chaque site obligatoire essayé sur chaque issue',
    opts: fx => opts(fx, { allowedNLegs: [1], allowSeq: false, amount: 5, cashObjective: 'gagner', sites: crossSites() }),
  },
  {
    name: 'cash-complement', fixture: mc,
    doc: 'Cash « gagner », mission Betclic seule : pari principal au minimum, complément sur PIWIx mieux coté',
    opts: fx => opts(fx, { allowedNLegs: [1], allowSeq: false, amount: 5, cashObjective: 'gagner', sites: crossSites(false) }),
  },
  {
    name: 'cash-ou-rembourse', fixture: bt,
    doc: 'Cash « gagner » uni-site Betclic, mise min. 5 €, cote min. 2 (mode simple du 05/12/2026) : nuls en couverture qui rembourse',
    opts: fx => opts(fx, {
      allowedNLegs: [1, 2], allowSeq: false, allowAsymLight: true, amount: 5, coteMin: 2, cashObjective: 'gagner',
      sites: { Betclic: site({ missions: [mission({ id: 'simple_main', montant: 5, objectif: 'gagner', coteMin: 2 })] }) },
    }),
  },
  {
    name: 'cash-issues-max', fixture: mc,
    doc: 'Cash « gagner », mission Betclic (cote 2,5 : Nul et Arsenal y suffisent), ou remboursé seul, une issue max. par site',
    opts: fx => opts(fx, {
      allowedNLegs: [1], allowSeq: false, amount: 5, cashObjective: 'gagner', sites: crossSites(false),
      allowMissionGuaranteed: false, maxMissionIssuesPerSite: 1,
    }),
  },
  {
    name: 'cash-mise-min-site', fixture: vp,
    doc: 'Cash « gagner », mission VBET, mise min. 7 € sur PIWIx (Back et Lay), simultané + séquentiel',
    opts: fx => opts(fx, {
      allowedNLegs: [1, 2], cashObjective: 'gagner', minStakes: { PIWIx: 7 },
      sites: { PIWIx: site(), VBET: site({ missions: [mission({ objectif: 'gagner' })] }) },
    }),
  },
  {
    name: 'fb-mise-min-site', fixture: vp,
    doc: 'Freebet 10 € VBET en priorité 1, mise fb min. par pari, mise min. 7 € sur PIWIx, simultané + séquentiel',
    opts: fx => opts(fx, {
      betType: 'fb', allowedNLegs: [1, 2], minStakes: { PIWIx: 7 },
      sites: { PIWIx: site(), VBET: site({ freebetAmount: 10, freebetPriority: 1 }) },
    }),
  },
  {
    name: 'cash-pari-perso', fixture: pp,
    doc: 'Cash, promo bet365 : mission mise totale 10 € en paris perso de cote 2+, couverture BTTS Non (Betclic, PIWIx Back / Lay)',
    opts: fx => persoOpts(fx),
  },
].map(s => ({ ...s, build: () => { const fx = fixture(s.fixture); return { fx, o: s.opts(fx) }; } }));
