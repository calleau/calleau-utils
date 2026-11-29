// Outils communs aux tests du moteur : chargement du moteur bundlé (tests/build.mjs), des cotes
// figées (tests/fixtures), scénarios et évaluation des résultats issue par issue.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));

export const eng = await import(new URL('./.build/engine.mjs', import.meta.url).href);

const fixtureCache = new Map();
export function fixture(name) {
  if (!fixtureCache.has(name)) {
    if (name === 'deux-bookmakers') fixtureCache.set(name, twoBookmakers());
    else if (name === 'missions-croisees') fixtureCache.set(name, crossMissions());
    else fixtureCache.set(name, JSON.parse(readFileSync(here(`./fixtures/${name}.json`), 'utf8')));
  }
  return fixtureCache.get(name);
}

// Fichier Unibet du 24/05 + un second bookmaker fictif « Autre » : cotes d'Unibet décalées de
// ±4 % (pseudo-aléatoire à graine fixe, donc reproductible). Sert le multi-sites entre deux
// bookmakers, absent des fichiers réels.
function twoBookmakers() {
  const j = structuredClone(fixture('unibet-2026-05-24'));
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const ev of Object.values(j.data)) for (const m of Object.values(ev.markets || {})) for (const o of Object.values(m)) {
    const v = o.Unibet;
    const b = typeof v === 'number' ? v : v?.odds;
    if (typeof b !== 'number') continue;
    o.Autre = Math.round(Math.max(1.01, b * (0.96 + 0.08 * rnd())) * 100) / 100;
  }
  return j;
}

// Un match, trois sites (exemple du 29/11/2026) : Betclic et Unibet (bookmakers), PIWIx (exchange,
// Back seul, 3 % de commission). Règles de couverture et durées figées du fichier VBET + PIWIx.
// Sert les missions sur deux sites obligatoires et le complément au meilleur site (v7.20.0).
function crossMissions() {
  const base = fixture('vbet-piwix-2026-11-13');
  const px = o => ({ Back: { odds: o, odds_net: Math.round((1 + (o - 1) * 0.97) * 1000) / 1000 } });
  return {
    coverageRules: base.coverageRules, seqTiming: base.seqTiming,
    data: {
      'PSG vs Arsenal_2026-12-10T20:00': {
        sport: 'Foot', dateTime: '2026-12-10T20:00:00.000Z', competition: 'Ligue des champions',
        opponents: { 1: 'PSG', 2: 'Arsenal' },
        markets: { '1X2': {
          1: { Betclic: 2.05, Unibet: 2.06, PIWIx: px(2.4) },
          X: { Betclic: 2.6, Unibet: 2.6, PIWIx: px(2.8) },
          2: { Betclic: 3.06, Unibet: 3.02, PIWIx: px(3.08) },
        } },
      },
    },
  };
}

// Réglages du moteur : valeurs par défaut de l'interface, surchargées par le scénario.
export function opts(fx, over = {}) {
  return {
    coverageRules: fx.coverageRules, seqTiming: fx.seqTiming,
    betType: 'cash', sites: {}, allowedNLegs: [1, 2],
    amountMode: 'mise_min_par_pari', amount: 10, cashObjective: 'miser',
    coteMin: 0, coteMinParSelection: 0,
    allowSeq: true, allowSimult: true, allowUni: true, allowMulti: true,
    allowSym: true, allowAsym: false, allowAsymLight: false,
    ...over,
  };
}

export const site = (over = {}) => ({ freebetAmount: 0, freebetPriority: 3, missions: [], ...over });
export const mission = (over = {}) => ({
  id: 'm1', number: 1, importance: 'obligatoire', montantMode: 'mise_min', montant: 10,
  objectif: 'miser', coteMin: 0, coteMinParSelection: 0, nbCombinesMin: 1, ...over,
});

// Signature d'un résultat : méthode, paris (site, sélections, mise), profit.
export const signature = r => [r.timing, r.placement, r.symmetry,
  r.bets.map(b => `${b.site}:${b.betType}:${b.role}:${b.seqStep ?? ''}:` + b.legs.map(l => `${l.eventKey}|${l.marketName}|${l.outcomeName}|${l.betType}`).join('*') + `:${b.stake.toFixed(4)}`).join('/'),
  r.profit.toFixed(4)].join('#');

// ===== Évaluation =====

const val = (data, l, s) => data[l.eventKey]?.markets?.[l.marketName]?.[l.outcomeName]?.[s];
const isLay = b => b.legs.some(l => l.betType === 'Lay');

// Cote nette d'un pari Back (combiné : produit arrondi au centime, comme le moteur).
function netOdds(data, b) {
  if (b.boosted) return b.odds;
  const p = b.legs.reduce((x, l) => x * eng.getBackOdds(val(data, l, b.site)), 1);
  return b.legs.length > 1 ? Math.round(p * 100) / 100 : p;
}

// Cash immobilisé par un pari (engagement d'un Lay), 0 pour un freebet.
export const cashOut = b => b.betType === 'fb' ? 0 : (b.liability ?? b.stake);

// Montant crédité si le pari gagne (freebet : mise non rendue ; Lay : engagement + mise − commission).
export function returnIfWon(data, b) {
  if (isLay(b)) return b.liability + b.stake * (1 - eng.getLayInfo(val(data, b.legs[0], b.site)).c);
  const o = netOdds(data, b);
  return b.betType === 'fb' ? b.stake * (o - 1) : b.stake * o;
}

// Simultané : une seule issue du covering set gagne, jouée par un pari ou par plusieurs (même
// sélection répartie sur plusieurs sites, ex. deux sites en priorité 1) ; résultat de chaque issue.
export function simultOutcomes(data, r) {
  const spent = r.bets.reduce((s, b) => s + cashOut(b), 0);
  const groups = new Map();
  for (const b of r.bets) {
    const k = b.legs.map(l => `${l.eventKey}|${l.marketName}|${l.outcomeName}|${l.betType}`).join('*');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  return [...groups.values()].map(bs => ({
    bet: bs[0], bets: bs,
    net: bs.reduce((s, b) => s + returnIfWon(data, b), 0) - spent,
  }));
}

// Séquentiel : déroulements réels. La couverture de l'étape i n'est placée que si les sélections
// précédentes ont gagné ; si elle gagne, le combiné est perdu et la suite n'est pas placée.
export function seqOutcomes(data, r) {
  const principals = r.bets.filter(b => b.role === 'principal');
  const steps = [...new Set(r.bets.filter(b => b.role === 'cover').map(b => b.seqStep))].sort((a, b) => a - b);
  const principalCash = principals.reduce((s, b) => s + cashOut(b), 0);
  const out = [];
  let coversBefore = 0;
  for (const st of steps) {
    const bs = r.bets.filter(b => b.role === 'cover' && b.seqStep === st);
    const placed = bs.reduce((s, b) => s + cashOut(b), 0);
    // Couverture répartie : chaque pari de l'étape rapporte la même chose (min par prudence).
    const ret = Math.min(...bs.map(b => returnIfWon(data, b)));
    out.push({ step: st, net: ret - principalCash - coversBefore - placed });
    coversBefore += placed;
  }
  const comboRet = Math.min(...principals.map(b => returnIfWon(data, b)));
  out.push({ step: 'combiné', net: comboRet - principalCash - coversBefore });
  return out;
}

export const close = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
