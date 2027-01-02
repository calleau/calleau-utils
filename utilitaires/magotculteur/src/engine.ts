import type {
  BetSpec, EngineOpts, Cover, Leg, LegRef, LayInfo,
  BetDetail, CoveringSetResult, AllResults, AmountConstraint, SeqTiming, Mission
} from './types';

export const MIN_GAP_MS = 90 * 60 * 1000;
const TOP_EVENTS = 30;
const TOP_SEQ = 50;
// Tolérance (€) des contrôles de montant des missions : une mise calée exactement sur
// le montant peut retomber juste en dessous par arrondi flottant (10 → 9,999999999999998).
const AMOUNT_EPS = 1e-6;
// Simultané multi-sites : répartitions des paris entre sites essayées au plus par ensemble de
// couverture avec plusieurs sites obligatoires (au-delà, le meilleur site obligatoire par pari).
const MAX_SITE_ASSIGNMENTS = 1024;

// Cote affichée au-dessus de la cote max (EngineOpts.coteMax), si elle est renseignée.
function aboveCoteMax(odds: number, opts: EngineOpts): boolean {
  return (opts.coteMax ?? 0) > 0 && odds > opts.coteMax!;
}

// Contraintes de montant Cash (cf. EngineOpts.amountConstraints).
function amountConstraints(opts: EngineOpts): AmountConstraint[] {
  const list = (opts.amountConstraints ?? []).filter(c => c.amount > 0);
  return list.length ? list : [{ mode: opts.amountMode, amount: opts.amount }];
}

// ===== MISES MINIMALES PAR SITE (v7.24.0) =====

// Facteur (≥ 1) qui porte chaque pari au moins à la mise minimale de son site (opts.minStakes).
// Toutes les mises d'un résultat sont relevées ensemble : les rapports entre issues (donc le taux
// et l'objectif Gagner / Miser / Perdre) sont conservés, le profit est multiplié d'autant.
function minStakeFactor(bets: { site: string; stake: number }[], opts: EngineOpts): number {
  const mins = opts.minStakes;
  if (!mins) return 1;
  let f = 1;
  for (const b of bets) {
    const m = mins[b.site];
    if (m > 0 && b.stake < m - AMOUNT_EPS) f = Math.max(f, m / b.stake);
  }
  return f;
}

// Les mises peuvent-elles être relevées ? Non si un montant total est imposé (mise totale ;
// en Freebet, mode avancé ou « Mise fb totale ») : les autres contraintes sont des minimums.
function stakesScalable(opts: EngineOpts): boolean {
  return !amountConstraints(opts).some(c => c.mode === 'mise_totale');
}

function C(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
  return Math.round(r);
}

// ===== HELPERS =====

export function isExchange(val: any): boolean {
  return val !== null && typeof val === 'object' && !Array.isArray(val) && ('Back' in val || 'Lay' in val);
}

export function getBackOdds(val: any): number | null {
  if (typeof val === 'number') return val;
  if (isExchange(val)) return val.Back?.odds_net ?? val.Back?.odds ?? null;
  if (val && typeof val === 'object' && typeof val.odds === 'number') return val.odds;
  return null;
}

// Gross back odds (pre-commission). For non-exchange sites this is the same as
// getBackOdds; for exchange sites we return the listed `odds` (not odds_net).
// Used for *display* — math always uses the net via getBackOdds.
export function getBackOddsGross(val: any): number | null {
  if (typeof val === 'number') return val;
  if (isExchange(val)) return val.Back?.odds ?? val.Back?.odds_net ?? null;
  if (val && typeof val === 'object' && typeof val.odds === 'number') return val.odds;
  return null;
}

export function getLayInfo(val: any): LayInfo | null {
  if (!isExchange(val) || !val.Lay) return null;
  const lGross = val.Lay.odds ?? null;
  const lNet = val.Lay.odds_net ?? null;
  if (!lNet || lNet <= 1) return null;
  const c = (lGross && lGross > 1) ? 1 - (lNet - 1) / (lGross - 1) : 0;
  const k = (lGross && lGross > 1) ? (lGross - c) / (1 - c) : lNet;
  return { lGross: lGross ?? lNet, lNet, c, k };
}

function kFromBk(odds: number) { return odds / (odds - 1); }

// Bookmakers arrondissent la cote finale d'un combiné à 2 décimales avant
// d'appliquer les gains. Le moteur fait pareil pour que les calculs (rate,
// stakes, profits) reflètent le vrai retour reçu par l'utilisateur.
function roundCombo(x: number): number { return Math.round(x * 100) / 100; }

// Noms déjà normalisés (v7.36.0) : les mêmes quelques centaines de marchés et d'issues reviennent
// des milliers de fois dans la recherche des règles. Vidé au-delà de NORM_CACHE_MAX (page longtemps ouverte).
const NORM_CACHE_MAX = 50_000;
const normCache = new Map<string, string>();
export function norm(s: string): string {
  let v = normCache.get(s);
  if (v === undefined) {
    v = s.toLowerCase().trim().replace(/[:.;,!?]+$/, '');
    if (normCache.size >= NORM_CACHE_MAX) normCache.clear();
    normCache.set(s, v);
  }
  return v;
}

export function collectSites(data: any): string[] {
  const sites = new Set<string>();
  for (const event of Object.values(data) as any[]) {
    for (const market of Object.values(event.markets || {}) as any[]) {
      for (const oddsMap of Object.values(market) as any[]) {
        if (oddsMap && typeof oddsMap === 'object' && !Array.isArray(oddsMap)) {
          for (const [site, val] of Object.entries(oddsMap))
            if (val != null && (typeof val === 'number' || typeof val === 'object')) sites.add(site);
        }
      }
    }
  }
  return [...sites].sort();
}

export function eventDisplayName(eventKey: string, event: any): string {
  // Tournoi (golf, v7.25.1) : son nom, pas ses ~150 participants mis bout à bout avec « vs »
  if (event?.type === 'competition' && event.nom_event) return String(event.nom_event);
  if (Array.isArray(event.opponents) && event.opponents.length >= 2)
    return event.opponents.join(' vs ');
  if (event.opponents && typeof event.opponents === 'object') {
    const vals = Object.values(event.opponents) as string[];
    if (vals.length >= 2) return vals.join(' vs ');
  }
  const m = eventKey.match(/^[^_]+_(.+?)_\d{4}-\d{2}-\d{2}/);
  return m ? m[1] : eventKey;
}

/**
 * Nom d'un événement dans un résultat. Tournoi (golf, v7.25.2) : suivi du ou des participants
 * pariés dans ce résultat (« Open de Maurice — Casey Jarvis ») ; match : eventDisplayName, suivi
 * des joueurs pariés sur un marché de buteurs (v7.34.0 : « PSG vs OM — Ousmane Dembélé »).
 */
export function resultEventLabel(eventKey: string, event: any, bets: LabelBet[]): string {
  const name = event ? eventDisplayName(eventKey, event) : eventKey;
  const isPick = event?.type === 'competition' ? () => true : (l: LabelLeg) => SCORER_MARKETS.has(l.marketName ?? '');
  const picks = [...new Set(bets.flatMap(b => b.legs.filter(l => l.eventKey === eventKey && isPick(l)).map(l => l.outcomeName)))];
  return picks.length ? `${name} — ${picks.join(', ')}` : name;
}

type LabelLeg = { eventKey: string; outcomeName: string; marketName?: string };
type LabelBet = { legs: LabelLeg[] };

/** Marchés dont chaque issue est un joueur (v7.34.0). */
export const SCORER_MARKETS = new Set(['Buteur', 'Premier Buteur', 'Dernier Buteur']);

/**
 * Buteurs d'un résultat exposés au risque du remplaçant (v7.34.0) : PIWIx annule le pari d'un joueur qui
 * ne commence pas le match, un bookmaker le garde s'il entre en jeu. Sans risque une fois les compositions
 * sorties (`compositions: true`, noté par Betxtractor-3000) : PIWIx ne cote plus que les titulaires.
 */
export function substituteRisk(data: any, bets: LabelBet[]): string[] {
  const names = bets.flatMap(b => b.legs)
    .filter(l => SCORER_MARKETS.has(l.marketName ?? '') && !['Aucun buteur', 'Autre joueur'].includes(l.outcomeName)
      && data?.[l.eventKey]?.compositions !== true)
    .map(l => l.outcomeName);
  return [...new Set(names)];
}

// Créés une fois (v7.36.0) : toLocaleDateString en recrée un à chaque appel, c'était 14 % du séquentiel.
const DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });
const TIME_FORMAT = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function formatDate(dt: string | null | undefined): string {
  if (!dt) return '';
  try {
    const d = new Date(dt);
    return DATE_FORMAT.format(d) + ' ' + TIME_FORMAT.format(d);
  } catch { return ''; }
}

// ===== COVERAGE RULES ENGINE =====

function isRegexStr(s: string): boolean { return typeof s === 'string' && s.startsWith('/'); }

// Regex des règles compilées une fois (v7.36.0). Utilisées seulement par String.match, qui repart
// toujours du début : les partager est sans effet de bord.
const regexCache = new Map<string, RegExp | null>();
function parseRegexStr(s: string): RegExp | null {
  let re = regexCache.get(s);
  if (re === undefined) {
    const m = s.match(/^\/(.*)\/([gimsuy]*)$/);
    re = m ? new RegExp(m[1], m[2] || 'i') : null;
    regexCache.set(s, re);
  }
  return re;
}

function resolveTemplate(template: string, bindings: Record<string, string>): string {
  return template.replace(/\$(\w+)(~[^\s$]+)?/g, (_, ref, transform) => {
    let val = ref === 'market' ? (bindings.$market || '') : (bindings[`$${ref}`] ?? '');
    if (transform === '~12')
      val = val.replace(/1/g, '\x00').replace(/2/g, '1').replace(/\x00/g, '2');
    else if (transform === '~+-')
      val = val.replace(/\+/g, '\x00').replace(/-/g, '+').replace(/\x00/g, '-');
    return val;
  });
}

function matchBetSpec(spec: BetSpec, marketName: string, outcomeName: string): Record<string, string> | null {
  let bindings: Record<string, string> = {};
  if (isRegexStr(spec.market)) {
    const re = parseRegexStr(spec.market);
    const m = re && marketName.match(re);
    if (!m) return null;
    bindings.$market = marketName;
    for (let i = 1; i < m.length; i++) bindings[`$m${i}`] = m[i];
  } else if (spec.market.includes('$')) {
    return null;
  } else {
    if (norm(spec.market) !== norm(marketName)) return null;
    bindings.$market = marketName;
  }
  if (isRegexStr(spec.issue)) {
    const re = parseRegexStr(spec.issue);
    const m = re && outcomeName.match(re);
    if (!m) return null;
    for (let i = 1; i < m.length; i++) bindings[`$${i}`] = m[i];
  } else if (spec.issue.includes('$')) {
    if (norm(resolveTemplate(spec.issue, bindings)) !== norm(outcomeName)) return null;
  } else {
    if (norm(spec.issue) !== norm(outcomeName)) return null;
  }
  return bindings;
}

function resolveCoverSpec(spec: BetSpec, bindings: Record<string, string>): { market: string; issue: string; betType: 'Back' | 'Lay' } | null {
  if (isRegexStr(spec.market) || isRegexStr(spec.issue)) return null;
  const market = resolveTemplate(spec.market, bindings);
  const issue = resolveTemplate(spec.issue, bindings);
  return (market && issue) ? { market, issue, betType: spec.betType } : null;
}

function hasPrice(oddsMap: any, betType: 'Back' | 'Lay'): boolean {
  for (const val of Object.values(oddsMap || {})) {
    if (betType === 'Back') {
      const o = getBackOdds(val);
      if (o && o > 1) return true;
    } else {
      if (getLayInfo(val)) return true;
    }
  }
  return false;
}

function findMarketEntry(markets: any, marketName: string): [string, any] | null {
  const n = norm(marketName);
  for (const [name, market] of Object.entries(markets))
    if (norm(name) === n) return [name, market];
  return null;
}

function findOutcomeEntry(market: any, outcomeName: string): [string, any] | null {
  const n = norm(outcomeName);
  for (const [name, oddsMap] of Object.entries(market))
    if (norm(name) === n) return [name, oddsMap];
  return null;
}

// ===== COVER SEARCH (for sequential method) =====

// Placement d'un combiné séquentiel (C9, v7.16.0) : uni-site = toutes les couvertures sur le site
// du combiné ; multi-sites = toutes sur d'autres sites. Calculés séparément (prepareSeq), jamais
// mélangés dans un même résultat.
type SeqPlacement = 'uni' | 'multi';
const seqSiteAllowed = (s: string, site: string, placement: SeqPlacement) => (s === site) === (placement === 'uni');

function findCoversForOutcome(event: any, mainMarketName: string, mainOutcomeName: string, mainBetType: 'Back' | 'Lay', site: string, placement: SeqPlacement, opts: EngineOpts): Cover[] {
  const covers: Cover[] = [];
  const seen = new Set<string>();
  for (const rule of opts.coverageRules) {
    if (rule.issues !== 2) continue;
    const sideKeys = (['A', 'B'] as const).filter(k => rule[k]);
    for (const sideAKey of sideKeys) {
      const sideBKey = sideKeys.find(k => k !== sideAKey)!;
      for (const opt of rule[sideAKey]!) {
        if (opt.betType !== mainBetType) continue;
        const bindings = matchBetSpec(opt, mainMarketName, mainOutcomeName);
        if (!bindings) continue;
        for (const coverOpt of rule[sideBKey]!) {
          const resolved = resolveCoverSpec(coverOpt, bindings);
          if (!resolved) continue;
          const mEntry = findMarketEntry(event.markets || {}, resolved.market);
          if (!mEntry) continue;
          const [mName, mData] = mEntry;
          const oEntry = findOutcomeEntry(mData, resolved.issue);
          if (!oEntry) continue;
          const [oName, oddsMap] = oEntry;
          for (const [s, val] of Object.entries(oddsMap as any)) {
            if (resolved.betType === 'Lay' && s === site) continue;
            // Uni-site / Multi-sites (séquentiel) : la couverture est sur le site du
            // principal (uni) ou sur un autre (multi).
            if (!seqSiteAllowed(s, site, placement)) continue;
            if (resolved.betType === 'Lay') {
              const lay = getLayInfo(val);
              if (!lay) continue;
              const key = `L:${mName}:${oName}:${s}`;
              if (seen.has(key)) continue; seen.add(key);
              covers.push({ type: 'lay', site: s, marketName: mName, outcomeName: oName,
                odds: lay.lNet, oddsGross: lay.lGross, lGross: lay.lGross, c: lay.c, k: lay.k });
            } else {
              const o = getBackOdds(val);
              if (!o || o <= 1) continue;
              const oGross = getBackOddsGross(val) ?? o;
              // Cotes min. et max. : comme en simultané, aussi pour une couverture sur le site
              // du principal (tous les paris du site principal).
              if (s === site && opts.coteMin > 0 && oGross < opts.coteMin) continue;
              if (s === site && aboveCoteMax(oGross, opts)) continue;
              const key = `B:${mName}:${oName}:${s}`;
              if (seen.has(key)) continue; seen.add(key);
              covers.push({ type: 'bk', site: s, marketName: mName, outcomeName: oName,
                odds: o, oddsGross: oGross, lGross: null, c: null, k: kFromBk(o) });
            }
          }
        }
        break;
      }
    }
  }
  return covers;
}

function collectLegsForSite(data: any, site: string, placement: SeqPlacement, opts: EngineOpts): Leg[] {
  const legs: Leg[] = [];
  for (const [eventKey, event] of Object.entries(data) as [string, any][]) {
    const evName = eventDisplayName(eventKey, event);
    const evDate = formatDate(event.dateTime);
    const evComp = event.competition || event.tournoi || '';
    const dateTime = event.dateTime ? new Date(event.dateTime).getTime() : null;
    for (const [marketName, market] of Object.entries(event.markets || {}) as [string, any][]) {
      for (const [outcomeName, oddsMap] of Object.entries(market) as [string, any][]) {
        if (!oddsMap || typeof oddsMap !== 'object' || Array.isArray(oddsMap)) continue;
        const fbVal = oddsMap[site];
        if (fbVal == null) continue;

        // Back principal candidate. Pas sur un exchange : il ne propose pas de combinés (C4).
        if (isExchange(fbVal)) continue;
        const b = getBackOdds(fbVal);
        const bGross = getBackOddsGross(fbVal) ?? b;
        // Pas de filtre coteMin par sélection : en séquentiel, la cote min. porte sur la cote
        // du combiné (trySeqCombo), comme en simultané.
        if (b && b > 1 && bGross) {
          const covers = findCoversForOutcome(event, marketName, outcomeName, 'Back', site, placement, opts);
          if (covers.length) {
            const bestCover = covers.reduce((best, cov) => cov.k < best.k ? cov : best);
            legs.push({ eventKey, evName, evDate, evComp, dateTime, marketName, outcomeName, betType: 'Back', b, bGross, layInfo: null, covers, bestCover, bestK: bestCover.k });
          }
        }

        // Pas de principal Lay : un combiné ne peut pas être Lay (le séquentiel ne fait que des combinés).
      }
    }
  }
  return legs;
}

// ===== COVER SET GENERATORS =====

// The alternatives of a rule side are equivalent ways to bet the same outcome. Drop
// those beaten everywhere: another alternative of the same bet type is priced on each
// of their sites at odds at least as high. Lossless (same site, odds ≥, so coteMin and
// missions pass too) and keeps the cartesian product of sides small — e.g. 9-sided
// HT/FT with two equivalent markets on one bookmaker would otherwise yield 2^9 sets.
function pruneDominatedAlts(event: any, alts: LegRef[]): LegRef[] {
  if (alts.length < 2) return alts;
  const prices = alts.map(l => {
    const m = new Map<string, number>();
    for (const [site, val] of Object.entries(event.markets?.[l.marketName]?.[l.outcomeName] || {})) {
      let o: number | null;
      if (l.betType === 'Lay') {
        const lay = getLayInfo(val);
        o = lay && lay.lGross > 1 ? (lay.lGross - lay.c) / (lay.lGross - 1) : null;
      } else o = getBackOdds(val);
      if (o && o > 1) m.set(site, o);
    }
    return m;
  });
  const dominates = (j: number, i: number) => alts[j].betType === alts[i].betType
    && [...prices[i]].every(([site, o]) => (prices[j].get(site) ?? 0) >= o);
  // Equal everywhere (mutual dominance): keep the first one.
  return alts.filter((_, i) => !alts.some((_, j) => j !== i && dominates(j, i) && !(dominates(i, j) && i < j)));
}

// Build covering sets for an event, supporting both literal rules (rule#1..#5)
// and template/regex rules (rule#6..#7, wildcard). Strategy: try each side as
// "anchor". An anchor opt with a directly-matchable spec is matched against
// every market/outcome of the event, producing bindings. All sides then
// resolve their alternatives (literal-or-template, via resolveCoverSpec) from
// those bindings, including the anchor side itself (the anchor leg is added
// directly). Cartesian product gives the covering sets; sorted (betType,market,
// outcome) keys dedupe across anchors.
function computeCoverSets(data: any, eventKey: string, opts: EngineOpts): LegRef[][][] {
  const event = data[eventKey];
  if (!event) return [];
  const sets: LegRef[][][] = [];
  const seen = new Set<string>();
  // Un seul groupe par sélection, partagé par tous les ensembles du match : sa cote n'est lue
  // qu'une fois par site (withInfoCache).
  const groups = new Map<string, LegRef[]>();
  const groupOf = (l: LegRef): LegRef[] => {
    const k = `${l.betType}:${l.marketName}:${l.outcomeName}`;
    let g = groups.get(k);
    if (!g) { g = withInfoCache([l]); groups.set(k, g); }
    return g;
  };

  for (const rule of opts.coverageRules) {
    const sideKeys = (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const).filter(k => rule[k]);
    if (sideKeys.length < 2) continue;

    for (const anchorKey of sideKeys) {
      for (const anchorOpt of rule[anchorKey]!) {
        // The anchor opt must be directly matchable (not template-only).
        // matchBetSpec returns null for opts with $-templates that aren't regex.
        for (const [marketName, market] of Object.entries(event.markets || {}) as [string, any][]) {
          for (const [outcomeName, oddsMap] of Object.entries(market) as [string, any][]) {
            if (!oddsMap || typeof oddsMap !== 'object' || Array.isArray(oddsMap)) continue;
            const bindings = matchBetSpec(anchorOpt, marketName, outcomeName);
            if (!bindings) continue;
            if (!hasPrice(oddsMap, anchorOpt.betType)) continue;

            // Build per-side alternatives using these bindings.
            const sideAlts: LegRef[][] = [];
            let valid = true;
            for (const sk of sideKeys) {
              const alts: LegRef[] = [];
              const seenLeg = new Set<string>();
              const pushLeg = (mName: string, oName: string, betType: 'Back' | 'Lay') => {
                const key = `${betType}:${mName}:${oName}`;
                if (seenLeg.has(key)) return;
                seenLeg.add(key);
                alts.push({ eventKey, marketName: mName, outcomeName: oName, betType });
              };
              for (const opt of rule[sk]!) {
                if (sk === anchorKey && opt === anchorOpt) {
                  pushLeg(marketName, outcomeName, opt.betType);
                  continue;
                }
                const resolved = resolveCoverSpec(opt, bindings);
                if (!resolved) continue;
                const mEntry = findMarketEntry(event.markets || {}, resolved.market);
                if (!mEntry) continue;
                const oEntry = findOutcomeEntry(mEntry[1], resolved.issue);
                if (!oEntry) continue;
                if (!hasPrice(oEntry[1], resolved.betType)) continue;
                pushLeg(mEntry[0], oEntry[0], resolved.betType);
              }
              if (!alts.length) { valid = false; break; }
              sideAlts.push(pruneDominatedAlts(event, alts));
            }
            if (!valid) continue;

            // Cartesian product over per-side alternatives
            let combos: LegRef[][] = [[]];
            for (const alts of sideAlts) {
              const next: LegRef[][] = [];
              for (const prev of combos)
                for (const leg of alts) next.push([...prev, leg]);
              combos = next;
            }
            for (const legs of combos) {
              const key = legs.map(l => `${l.betType}:${l.marketName}:${l.outcomeName}`).sort().join('|');
              if (seen.has(key)) continue;
              seen.add(key);
              sets.push(legs.map(groupOf));
            }
          }
        }
      }
    }
  }
  return sets;
}

// For asym-light: one "anchor" event has its cover sides split into K combined sides
// (cross-producted with full sym covers of other events) + (total-K) single sides.
export interface AsymLightSplit {
  anchorIdx: number;
  comboSides: LegRef[][];
  singleSides: LegRef[][];
  otherCoverSets: LegRef[][][]; // aligned with eventKeys excluding anchorIdx
}

// Cover sets with many sides (e.g. 9-sided HT/FT) are only used for single-match covers:
// combined with another match they give 10+ bets with long-shot odds, and asym-light
// would enumerate 2^k splits per set.
const MAX_SIDES_IN_COMBO = 4;

// Cache des covering sets (D4, v7.17.0) : ils ne dépendent que des cotes du match et des règles,
// mais étaient recalculés à chaque combinaison de matchs (des milliers de fois par match). Clé :
// objet des cotes → objet des règles → match ; un nouveau calcul (worker, API) reçoit des objets
// neufs, l'ancien cache est libéré avec eux (WeakMap). Les ensembles sont gelés : un appelant qui
// les modifierait lèverait une erreur au lieu de corrompre le cache.
// `repeat` (v7.36.0) : nombre moyen d'ensembles combinables où revient une même sélection (cf. joinLegs).
interface CoverSetsEntry { all: LegRef[][][]; combo: LegRef[][][]; repeat: number }
const coverSetsCache = new WeakMap<object, WeakMap<object, Map<string, CoverSetsEntry>>>();

function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as any)) deepFreeze(v);
  }
  return x;
}

function coverSetsEntry(data: any, eventKey: string, opts: EngineOpts): CoverSetsEntry {
  let byRules = coverSetsCache.get(data);
  if (!byRules) { byRules = new WeakMap(); coverSetsCache.set(data, byRules); }
  let byEvent = byRules.get(opts.coverageRules);
  if (!byEvent) { byEvent = new Map(); byRules.set(opts.coverageRules, byEvent); }
  let e = byEvent.get(eventKey);
  if (!e) {
    const all = deepFreeze(computeCoverSets(data, eventKey, opts));
    const combo = Object.freeze(all.filter(cs => cs.length <= MAX_SIDES_IN_COMBO)) as LegRef[][][];
    const sides = combo.flat();
    e = { all, combo, repeat: sides.length ? sides.length / new Set(sides).size : 0 };
    byEvent.set(eventKey, e);
  }
  return e;
}

function getCoverSets(data: any, eventKey: string, opts: EngineOpts): LegRef[][][] {
  return coverSetsEntry(data, eventKey, opts).all;
}

function getComboCoverSets(data: any, eventKey: string, opts: EngineOpts): LegRef[][][] {
  return coverSetsEntry(data, eventKey, opts).combo;
}

// Note rapide d'un pari (meilleure cote tous sites) pour la présélection de l'asym. léger. null =
// pari inutilisable : pas coté, ou sous la cote min. sur les sites obligatoires sans autre site
// pour le prendre en couverture (comme le rejet de makeSimultResult). Un Lay n'est pas soumis à la
// cote min. (C3). c = part de mise par unité de retour (freebet : 1/(o − 1), cash : 1/o).
interface ScoreCtx { sites: string[]; obligSet: Set<string> }
interface GroupScore { c: number; o: number }

function groupScore(ctx: ScoreCtx, data: any, legs: LegRef[], opts: EngineOpts): GroupScore | null {
  let bestO = 0;
  let bestOblig = 0;
  let hasNonOblig = false;
  for (const s of ctx.sites) {
    const o = legGroupOdds(data, legs, s);
    if (!o) continue;
    if (o > bestO) bestO = o;
    if (ctx.obligSet.has(s)) {
      if (o > bestOblig) bestOblig = o;
    } else {
      hasNonOblig = true;
    }
  }
  if (bestO <= 1) return null;
  const isLayGroup = legs.some(l => l.betType === 'Lay');
  if (!isLayGroup && opts.coteMin > 0 && ctx.obligSet.size > 0 && bestOblig < opts.coteMin && !hasNonOblig) return null;
  if (!isLayGroup && opts.coteMin > 0 && ctx.obligSet.size === 0 && bestO < opts.coteMin) return null;
  return { c: opts.betType === 'fb' ? 1 / (bestO - 1) : 1 / bestO, o: bestO };
}

// Note d'un ensemble de paris à partir de Σ c, de la plus haute et de la plus basse cote. Plus
// haut = meilleur ; en cash, estimation de profit / montant selon le mode de montant, pour classer
// comme le tri final (avec « mise min. par pari », un taux plus bas peut perdre moins).
function finishScore(invSum: number, maxO: number, minO: number, opts: EngineOpts): number | null {
  if (invSum <= 0) return null;
  const rate = 1 / invSum;
  if (opts.betType === 'fb') return rate;
  // Cash, stakes_i = rate/o_i par unité de mise totale → profit/amount selon amountMode.
  if (opts.amountMode === 'mise_min_par_pari') return (rate - 1) * maxO / rate;
  if (opts.amountMode === 'profit_brut') return (rate - 1) / rate;
  // profit_net_min : gain net de chaque pari rate × (o − 1) / o, le plus petit (cote la plus basse) fixe l'échelle.
  if (opts.amountMode === 'profit_net_min') return (rate - 1) * minO / (rate * (minO - 1));
  return rate - 1; // mise_totale
}

// Asym. léger, présélection (D6, v7.18.0) : chaque découpage (match ancre, ensemble de l'ancre,
// sous-ensemble K de ses issues combinées, ensembles des autres matchs) est noté sans construire
// ses paris. Ses paris ne sont que des issues de l'ancre en simple ou une issue de l'ancre
// combinée avec un croisement des autres matchs : leurs notes sont calculées une fois, puis
// additionnées dans l'ordre de buildAsymLightLegs (simples, puis combinés), donc notes identiques
// au bit près à celles des paris construits. Seuls les découpages retenus sont construits
// (asymLightSplitOf, buildAsymLightLegs).
interface ScoredAsymLight {
  anchorIdx: number; anchorCs: LegRef[][]; subset: number[]; otherCs: LegRef[][][]; score: number;
}

// `limit` (v7.33.0) : seuls les `limit` meilleurs sont gardés, déjà triés (note décroissante, ordre
// de découverte à égalité, comme un tri stable de la liste complète). Avant, tous les découpages
// étaient gardés puis triés : ~9 millions pour un combiné de 3 matchs de rugby.
function scoreAsymLightSplits(data: any, eventKeys: string[], opts: EngineOpts, limit = Infinity): ScoredAsymLight[] {
  const out: ScoredAsymLight[] = [];
  const keep = (anchorIdx: number, anchorCs: LegRef[][], subset: number[], otherCs: LegRef[][][], score: number) => {
    if (out.length >= limit && !(score > out[out.length - 1].score)) return;
    // Position après tous ceux de note ≥ (stable)
    let lo = 0, hi = out.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (out[mid].score >= score) lo = mid + 1; else hi = mid; }
    out.splice(lo, 0, { anchorIdx, anchorCs, subset, otherCs, score });
    if (out.length > limit) out.pop();
  };
  const csPerEvent = eventKeys.map(ek => getComboCoverSets(data, ek, opts));
  if (csPerEvent.some(s => !s.length)) return out;
  const sites = Object.keys(opts.sites).length > 0 ? Object.keys(opts.sites) : collectSites(data);
  if (!sites.length) return out;
  const ctx: ScoreCtx = { sites, obligSet: new Set(getObligatorySites(opts)) };

  for (let anchorIdx = 0; anchorIdx < eventKeys.length; anchorIdx++) {
    const otherCoverSetLists = eventKeys.map((_, i) => csPerEvent[i]).filter((_, i) => i !== anchorIdx);
    const others: { cs: LegRef[][][]; crossed: LegRef[][] }[] = [];
    forEachCoverSetCombo(otherCoverSetLists, cs => others.push({ cs, crossed: generateCoveringBets(cs) }));

    // Notes des combinés d'une issue de l'ancre, calculées une fois par issue (v7.33.0) : une même
    // issue revient dans de nombreux ensembles de couverture de l'ancre.
    const combinedBySide = new Map<string, (GroupScore | null)[][]>();
    const combinedOf = (side: LegRef[]) => {
      const key = side.map(l => l.betType + '\u0001' + l.marketName + '\u0001' + l.outcomeName).join('\u0002');
      let v = combinedBySide.get(key);
      if (!v) {
        v = others.map(oc => oc.crossed.map(cross => groupScore(ctx, data, joinLegs(side, cross), opts)));
        combinedBySide.set(key, v);
      }
      return v;
    };

    for (const anchorCs of csPerEvent[anchorIdx]) {
      const k = anchorCs.length;
      if (k < 2) continue;
      const single = anchorCs.map(side => groupScore(ctx, data, side, opts));
      // combined[i][j] : notes des paris de l'issue i combinée avec les croisements de others[j].
      const combined = anchorCs.map(combinedOf);
      const sideIdxs = anchorCs.map((_, i) => i);
      for (let K = 1; K <= k - 1; K++) {
        forEachCombo(sideIdxs, K, subset => {
          const inSub = sideIdxs.map(i => subset.includes(i));
          for (let j = 0; j < others.length; j++) {
            let inv = 0, maxO = 0, minO = Infinity, ok = true;
            const add = (g: GroupScore | null) => {
              if (!g) { ok = false; return; }
              inv += g.c;
              if (g.o > maxO) maxO = g.o;
              if (g.o < minO) minO = g.o;
            };
            for (let i = 0; i < k && ok; i++) if (!inSub[i]) add(single[i]);
            for (const i of subset) {
              if (!ok) break;
              for (const g of combined[i][j]) { add(g); if (!ok) break; }
            }
            if (!ok) continue;
            const score = finishScore(inv, maxO, minO, opts);
            if (score !== null) keep(anchorIdx, anchorCs, subset, others[j].cs, score);
          }
        });
      }
    }
  }
  return out;
}

function asymLightSplitOf(sc: ScoredAsymLight): AsymLightSplit {
  return {
    anchorIdx: sc.anchorIdx,
    comboSides: sc.subset.map(i => sc.anchorCs[i]),
    singleSides: sc.anchorCs.filter((_, i) => !sc.subset.includes(i)),
    otherCoverSets: sc.otherCs,
  };
}

// Build the legs array (first singles, then combined groups) from an asym-light split
function buildAsymLightLegs(split: AsymLightSplit): LegRef[][] {
  const { comboSides, singleSides, otherCoverSets } = split;
  const otherCrossed = generateCoveringBets(otherCoverSets); // list of leg groups (one leg per other event)
  const combinedGroups: LegRef[][] = [];
  for (const anchorSide of comboSides) {
    for (const otherLegs of otherCrossed) {
      combinedGroups.push(joinLegs(anchorSide, otherLegs));
    }
  }
  return [...singleSides, ...combinedGroups];
}

// ===== ASYMÉTRIQUE (spécification) =====
// Un match « ancre » et un de ses ensembles de couverture : chaque issue de l'ancre est jouée seule,
// ou combinée avec un ensemble de couverture des autres matchs choisi pour elle. Exemple de la
// spécification (1X2) : M1 1 × M2 {1, X, 2} ; M1 X × M2 {1X, 2} ; M1 2 seul.
//  - asym. léger : le même ensemble pour toutes les issues combinées ;
//  - symétrique : aucune issue seule, le même ensemble partout.
// L'asymétrique exige donc au moins deux issues combinées avec des ensembles différents (sinon c'est
// un doublon des deux autres méthodes).
// Combinatoire : pour chaque autre match, ses ASYM_TOP_PER_EVENT meilleurs ensembles ; pour chaque
// issue de l'ancre, ses ASYM_TOP_PER_BRANCH meilleures combinaisons + le simple ; score rapide
// additif (meilleures cotes, comme scoreLegsArray).
const ASYM_TOP_PER_BRANCH = 3;
const MAX_ASYM = 20;

interface AsymStructure { anchorIdx: number; legs: LegRef[][]; score: number }

function getAsymStructures(data: any, eventKeys: string[], opts: EngineOpts): AsymStructure[] {
  const n = eventKeys.length;
  const csPer = eventKeys.map(ek => getComboCoverSets(data, ek, opts));
  if (csPer.some(cs => !cs.length)) return [];
  const sites = Object.keys(opts.sites).length > 0 ? Object.keys(opts.sites) : collectSites(data);
  if (!sites.length) return [];
  const fb = opts.betType === 'fb';
  const topPerEvent = n === 2 ? 4 : 2;

  // Part de mise d'un pari à sa meilleure cote, par unité de retour (dutching) ; null = pas coté.
  const costCache = new Map<string, number | null>();
  const groupCost = (legs: LegRef[]): number | null => {
    const k = legs.map(l => `${l.eventKey}|${l.betType}:${l.marketName}:${l.outcomeName}`).join('+');
    if (costCache.has(k)) return costCache.get(k)!;
    let best = 0;
    for (const site of sites) {
      const o = legGroupOdds(data, legs, site);
      if (o && o > best) best = o;
    }
    const c = best > 1 ? (fb ? 1 / (best - 1) : 1 / best) : null;
    costCache.set(k, c);
    return c;
  };
  const setCost = (groups: LegRef[][]): number => {
    let c = 0;
    for (const g of groups) { const x = groupCost(g); if (x == null) return Infinity; c += x; }
    return c;
  };
  const csKey = (cs: LegRef[][]) => cs.map(g => g.map(l => `${l.betType}:${l.marketName}:${l.outcomeName}`).join('+')).sort().join('|');

  const out: AsymStructure[] = [];
  for (let a = 0; a < n; a++) {
    const others = eventKeys.map((_, i) => i).filter(i => i !== a);
    // Meilleurs ensembles de couverture de chaque autre match (joués en simples).
    const topCs = others.map(i => csPer[i]
      .map(cs => ({ cs, c: setCost(cs) }))
      .filter(x => isFinite(x.c))
      .sort((x, y) => x.c - y.c)
      .slice(0, topPerEvent)
      .map(x => x.cs));
    if (topCs.some(l => !l.length)) continue;
    // Options d'une issue combinée : un ensemble de couverture par autre match.
    const options: LegRef[][][][] = [];
    forEachCoverSetCombo(topCs, chosen => options.push(chosen));

    for (const anchorCs of csPer[a]) {
      if (anchorCs.length < 2) continue;
      // Par issue de l'ancre : seule, ou combinée avec ses meilleures options.
      const branches = anchorCs.map(side => {
        const choices: { key: string; groups: LegRef[][]; cost: number }[] = [];
        const single = groupCost(side);
        if (single != null) choices.push({ key: '', groups: [side], cost: single });
        const combined = options.map(opt => {
          const groups = generateCoveringBets(opt).map(cross => [...side, ...cross]);
          return { key: opt.map(csKey).join('#'), groups, cost: setCost(groups) };
        }).filter(c => isFinite(c.cost)).sort((x, y) => x.cost - y.cost).slice(0, ASYM_TOP_PER_BRANCH);
        return [...choices, ...combined];
      });
      if (branches.some(b => !b.length)) continue;
      let partial: { keys: string[]; groups: LegRef[][]; cost: number }[] = [{ keys: [], groups: [], cost: 0 }];
      for (const b of branches) {
        partial = partial.flatMap(p => b.map(c => ({ keys: [...p.keys, c.key], groups: [...p.groups, ...c.groups], cost: p.cost + c.cost })));
      }
      for (const p of partial) {
        if (new Set(p.keys.filter(k => k)).size < 2) continue; // asym. léger ou symétrique
        out.push({ anchorIdx: a, legs: p.groups, score: 1 / p.cost });
      }
    }
  }
  return out;
}

// ===== UTILITY COMBINATORICS =====

function forEachCombo<T>(arr: T[], k: number, fn: (combo: T[]) => void) {
  function rec(start: number, combo: T[]) {
    if (combo.length === k) { fn(combo.slice()); return; }
    for (let i = start; i < arr.length; i++) {
      combo.push(arr[i]);
      rec(i + 1, combo);
      combo.pop();
    }
  }
  rec(0, []);
}

// Nombre d'éléments traités par un shard parmi `total` numérotés 0..total-1
// (counter % count === index).
function shardShare(total: number, shard?: ComputeShard): number {
  if (!shard) return total;
  return total > shard.index ? Math.ceil((total - shard.index) / shard.count) : 0;
}

// Progression d'un calcul (simultané puis séquentiel) sur un seul total, connu d'avance,
// limité à la part du shard : l'interface additionne les workers.
interface Progress { step(detail: string): void; flush(): void }

function makeProgress(total: number, onProgress?: (detail: string, done: number, total: number) => void): Progress {
  let done = 0, last = 0, lastDetail = '';
  return {
    step(detail) {
      done++;
      lastDetail = detail;
      const now = Date.now();
      if (now - last >= 50) { last = now; onProgress?.(detail, done, total); }
    },
    // Dernier point, sinon le compteur s'arrête sur l'avant-dernier envoi (< 50 ms).
    flush() { onProgress?.(lastDetail, done, total); },
  };
}

function forEachCoverSetCombo(coverSetsPerEvent: LegRef[][][][], fn: (chosen: LegRef[][][]) => void) {
  function rec(idx: number, chosen: LegRef[][][]) {
    if (idx === coverSetsPerEvent.length) { fn(chosen); return; }
    for (const s of coverSetsPerEvent[idx]) rec(idx + 1, [...chosen, s]);
  }
  rec(0, []);
}

function generateCoveringBets(coveringSets: LegRef[][][]): LegRef[][] {
  let result: LegRef[][] = [[]];
  for (const groups of coveringSets) {
    result = result.flatMap(prev => groups.map(legGroup => prev.length ? joinLegs(prev, legGroup) : legGroup));
  }
  return result;
}

// ===== NEW SITE HELPERS =====

function getObligatorySites(opts: EngineOpts): string[] {
  if (opts.betType === 'fb') {
    return Object.entries(opts.sites)
      .filter(([, cfg]) => cfg.freebetPriority === 1 && cfg.freebetAmount > 0)
      .map(([s]) => s);
  }
  return Object.entries(opts.sites)
    .filter(([, cfg]) => cfg.missions.some(m => m.importance === 'obligatoire'))
    .map(([s]) => s);
}

// Sites obligatoires au sens de la spécification : en plus des précédents (Freebet : sites en
// priorité 1), les sites ayant une mission obligatoire. Ils doivent tous recevoir au moins un
// pari ; en Freebet, un site à mission sans priorité 1 y reçoit un pari cash.
function getRequiredSites(opts: EngineOpts): string[] {
  const sites = new Set(getObligatorySites(opts));
  for (const [s, cfg] of Object.entries(opts.sites))
    if (cfg.missions.some(m => m.importance === 'obligatoire')) sites.add(s);
  return [...sites];
}

function getFreebetEligibleSites(opts: EngineOpts): string[] {
  return Object.entries(opts.sites)
    .filter(([, cfg]) => cfg.freebetPriority <= 2 && cfg.freebetAmount > 0)
    .map(([s]) => s);
}

// Combined back odds for a group of legs on one site; null if unavailable/filtered
function legGroupOdds(data: any, legRefs: LegRef[], site: string): number | null {
  const info = legGroupInfo(data, legRefs, site);
  return info ? info.effOdds : null;
}

// Rich info for a leg group on a site:
//  - Back combo (1+ legs, all Back): effOdds = combined back odds, displayOdds = same.
//  - Lay single (1 leg, Lay): effOdds = (lGross-c)/(lGross-1), displayOdds = lNet, layInfo set.
//  - Mixed Back/Lay or multi-leg containing a Lay: invalid (returns null).
export interface LegGroupInfo {
  effOdds: number;          // for dutching math: cashCommitted/T = 1/effOdds, payoutOnWin = T
  displayOdds: number;      // Back: combined odds; Lay: lNet
  isLay: boolean;
  layInfo: LayInfo | null;
}

// ===== COTES MÉMORISÉES (v7.36.0) =====
// Un même combiné (ex. « 1 » du match A + « +2,5 » du match B) revient dans de nombreux croisements
// et répartitions de sites : sur un export de foot, 23 lectures de sa cote en moyenne. Chaque
// groupe de sélections est donc un objet unique, qui garde ses cotes par site :
//  - sélections seules : créées par computeCoverSets, gardées avec les covering sets ;
//  - combinés : créés par joinLegs, gardés le temps d'une combinaison de matchs (computeSimult).
// Propriété à clé Symbol : ni copiée par postMessage, ni écrite en JSON.
const INFO_CACHE = Symbol('infoCache');
type CachedGroup = LegRef[] & { [INFO_CACHE]?: Map<string, LegGroupInfo | null> };

function withInfoCache(g: LegRef[]): LegRef[] {
  (g as CachedGroup)[INFO_CACHE] = new Map();
  return g;
}

// Mémoriser un combiné qui ne revient presque jamais coûte plus que relire sa cote (TOP 14, ~100
// covering sets par match tous différents : +40 % de temps). Activé par computeSimult si une même
// combinaison de sélections revient en moyenne au moins JOIN_MIN_REPEAT fois. null = désactivé.
const JOIN_MIN_REPEAT = 3;
let joinCache: Map<LegRef[], Map<LegRef[], LegRef[]>> | null = null;

function joinLegs(a: LegRef[], b: LegRef[]): LegRef[] {
  if (!joinCache) return [...a, ...b];
  let byB = joinCache.get(a);
  if (!byB) { byB = new Map(); joinCache.set(a, byB); }
  let g = byB.get(b);
  if (!g) { g = withInfoCache([...a, ...b]); byB.set(b, g); }
  return g;
}

function legGroupInfo(data: any, legRefs: LegRef[], site: string): LegGroupInfo | null {
  const cache = (legRefs as CachedGroup)[INFO_CACHE];
  if (!cache) return readLegGroupInfo(data, legRefs, site);
  let info = cache.get(site);
  if (info === undefined) { info = readLegGroupInfo(data, legRefs, site); cache.set(site, info); }
  return info;
}

// Appelée des millions de fois (D6) : boucles simples, sans allocation hors du résultat.
function readLegGroupInfo(data: any, legRefs: LegRef[], site: string): LegGroupInfo | null {
  const n = legRefs.length;
  let hasLay = false;
  for (let i = 0; i < n; i++) if (legRefs[i].betType === 'Lay') { hasLay = true; break; }
  if (hasLay && n > 1) return null; // no combined Lay, no mixed Back+Lay
  if (hasLay) {
    const { eventKey, marketName, outcomeName } = legRefs[0];
    const val = data[eventKey]?.markets?.[marketName]?.[outcomeName]?.[site];
    if (val == null) return null;
    const lay = getLayInfo(val);
    if (!lay) return null;
    const denom = lay.lGross - 1;
    if (denom <= 0) return null;
    const effOdds = (lay.lGross - lay.c) / denom;
    if (!isFinite(effOdds) || effOdds <= 1) return null;
    return { effOdds, displayOdds: lay.lGross, isLay: true, layInfo: lay };
  }
  // All-Back combo. effOdds (math) = product of net; displayOdds = product of gross.
  // Cotes min. / max. et cote min. par sélection : appliquées par les appelants (sur les seuls
  // paris des sites obligatoires), toujours sur la cote brute (affichée) (C4, v7.14.0).
  let combined = 1;
  let combinedGross = 1;
  for (let i = 0; i < n; i++) {
    const l = legRefs[i];
    const oddsMap = data[l.eventKey]?.markets?.[l.marketName]?.[l.outcomeName];
    if (!oddsMap) return null;
    const val = oddsMap[site];
    if (val == null) return null;
    let o: number | null, oGross: number;
    if (typeof val === 'number') { o = val; oGross = val; } // bookmaker : cote seule (cas courant)
    else {
      if (n > 1 && isExchange(val)) return null;
      o = getBackOdds(val);
      if (!o) return null;
      oGross = getBackOddsGross(val) ?? o;
    }
    if (!o || o <= 1) return null;
    combined *= o;
    combinedGross *= oGross;
  }
  if (n > 1) {
    combined = roundCombo(combined);
    combinedGross = roundCombo(combinedGross);
  }
  return { effOdds: combined, displayOdds: combinedGross, isLay: false, layInfo: null };
}

// For Lay groups, the per-group "stake" computed above represents the cash committed
// (liability). Convert to the displayed exchange-style amounts: bet.stake = lay stake
// (backer's amount on the exchange), bet.liability = cash committed.
function patchLayBets(bets: BetDetail[], groupInfos: LegGroupInfo[]): void {
  for (let i = 0; i < bets.length; i++) {
    const info = groupInfos[i];
    if (!info.isLay || !info.layInfo) continue;
    const liability = bets[i].stake;
    const denom = info.layInfo.lGross - 1;
    if (denom <= 0) continue;
    const layStake = liability / denom;
    bets[i] = {
      ...bets[i],
      stake: layStake,
      liability,
      betType: 'cash',
      odds: info.layInfo.lGross,
    };
  }
}

// ===== MISSION CHECKING =====

// Le pari remplit-il à lui seul la mission du site `site` ? Une mission se fait toujours en
// cash (spécification) : les paris freebet ne comptent pas. Les Lay non plus : ils ne servent
// qu'à couvrir (pas de mission sur un exchange, C3).
// Pari perso (v7.28.0) : marché combiné d'un même match, nommé « A & B » au format du Tableau
// (paris personnalisés bet365 « BTTS & Total buts », « 1X2 & BTTS »…, MyCombi Betclic
// « Combi_Vainqueur & Total points »). Sauf « Vainqueur & Total points » (v7.29.0) : ce nom
// ne désigne que les marchés tout faits du basket (Betclic, Unibet, Winamax, Betify), pas un
// pari construit par le joueur ; sa version MyCombi est « Combi_Vainqueur & Total points ».
const READY_MADE_COMBINED = new Set(['vainqueur & total points']);
export const isPersoMarket = (marketName: string): boolean => {
  const name = String(marketName || '');
  return / & /.test(name) && !READY_MADE_COMBINED.has(name.trim().toLowerCase());
};

function betMeetsMission(data: any, bet: BetDetail, site: string, mission: Mission): boolean {
  if (bet.site !== site || bet.betType === 'fb' || bet.legs.some(l => l.betType === 'Lay')) return false;
  if (bet.legs.length < (mission.nbCombinesMin || 1)) return false;
  if (mission.parisPerso && !bet.legs.every(l => isPersoMarket(l.marketName))) return false;
  if (mission.coteMin > 0 && bet.odds < mission.coteMin) return false;
  if (mission.coteMinParSelection > 0 && bet.legs.length > 1) {
    for (const lg of bet.legs) {
      const val = data[lg.eventKey]?.markets?.[lg.marketName]?.[lg.outcomeName]?.[bet.site];
      const o = getBackOddsGross(val);
      if (!o || o < mission.coteMinParSelection) return false;
    }
  }
  // Mise totale : le pari compte s'il remplit les critères ; le montant se juge sur le total des
  // paris qui comptent (checkAllMissions)
  if (mission.montantMode === 'mise_totale') return true;
  const minAmount = mission.montant - AMOUNT_EPS;
  if (mission.montantMode === 'mise_min') return bet.stake >= minAmount;
  if (mission.montantMode === 'profit_net_min') return bet.stake * (bet.odds - 1) >= minAmount;
  if (mission.montantMode === 'profit_brut') return bet.stake * bet.odds >= minAmount;
  return false;
}

function checkAllMissions(data: any, bets: BetDetail[], opts: EngineOpts): { satisfiedMissions: string[]; obligatoryOk: boolean } {
  const satisfiedMissions: string[] = [];
  let obligatoryOk = true;

  for (const [site, cfg] of Object.entries(opts.sites)) {
    for (const mission of cfg.missions) {
      const counted = bets.filter(bet => betMeetsMission(data, bet, site, mission));
      // Mise totale (v7.28.0) : en une ou plusieurs fois, le total des paris qui comptent
      const ok = mission.montantMode === 'mise_totale'
        ? counted.length > 0 && counted.reduce((s, b) => s + b.stake, 0) >= mission.montant - AMOUNT_EPS
        : counted.length > 0;
      if (ok) for (const bet of counted) (bet.satisfiedMissions ||= []).push(mission.id);
      if (ok) {
        satisfiedMissions.push(mission.id);
      } else if (mission.importance === 'obligatoire') {
        obligatoryOk = false;
      }
    }
  }

  // For freebet mode: check P1 sites have enough freebet stake used
  if (opts.betType === 'fb') {
    for (const [site, cfg] of Object.entries(opts.sites)) {
      if (cfg.freebetPriority !== 1 || cfg.freebetAmount <= 0) continue;
      const fbStake = bets
        .filter(b => b.site === site && b.betType === 'fb')
        .reduce((s, b) => s + b.stake, 0);
      if (fbStake < cfg.freebetAmount * 0.98) {
        obligatoryOk = false;
      }
    }
  }

  return { satisfiedMissions, obligatoryOk };
}

// ===== MISSION GARANTIE / MISSION OU REMBOURSÉ (v7.19.0) =====

// Issues d'un résultat : pour chacune, les paris placés et ceux qui gagnent.
//  - Simultané : une seule sélection du covering set gagne, jouée par un pari ou par plusieurs
//    (même sélection répartie sur plusieurs sites) ; tous les paris sont placés.
//  - Séquentiel : déroulements réels. La couverture de l'étape i (seqStep) n'est placée que si
//    les sélections précédentes ont gagné ; si elle gagne, les combinés sont perdus et la suite
//    n'est jamais placée. Si tout passe, un seul des combinés gagne (issues jouées multiples).
interface Scenario { placed: BetDetail[]; won: BetDetail[] }

// Sélection jouée par un pari (même clé = même issue, quel que soit le site).
const betIssueKey = (b: BetDetail): string =>
  b.legs.map(l => `${l.eventKey}|${l.marketName}|${l.outcomeName}|${l.betType}`).join('*');

function resultScenarios(r: CoveringSetResult): Scenario[] {
  if (r.timing === 'simult') {
    // Paris de même sélection : même objet `legs`, celui du covering set (v7.36.0, sans clé texte).
    const groups = new Map<LegRef[], BetDetail[]>();
    for (const b of r.bets) {
      const g = groups.get(b.legs);
      if (g) g.push(b); else groups.set(b.legs, [b]);
    }
    return [...groups.values()].map(won => ({ placed: r.bets, won }));
  }
  const combos = r.bets.filter(b => b.role === 'principal');
  const covers = r.bets.filter(b => b.role === 'cover');
  const out: Scenario[] = covers.map(c => ({
    placed: [...combos, ...covers.filter(o => (o.seqStep ?? 0) <= (c.seqStep ?? 0))],
    won: [c],
  }));
  for (const c of combos) out.push({ placed: r.bets, won: [c] });
  return out;
}

// Missions obligatoires « Gagner » / « Perdre » validées sur chaque issue ? Gagner : un pari
// gagnant de l'issue remplit la mission ; Perdre : un pari placé et perdant la remplit. Les
// missions « Miser » sont validées dès que le pari est placé (toujours garanties). undefined :
// pas de telle mission (Freebet, Miser, sans mission).
function isMissionGuaranteed(data: any, r: CoveringSetResult, opts: EngineOpts): boolean | undefined {
  if (opts.betType !== 'cash') return undefined;
  const missions: { site: string; m: Mission }[] = [];
  for (const [site, cfg] of Object.entries(opts.sites)) {
    for (const m of cfg.missions) {
      if (m.importance === 'obligatoire' && (m.objectif === 'gagner' || m.objectif === 'perdre')) missions.push({ site, m });
    }
  }
  if (!missions.length) return undefined;
  for (const sc of resultScenarios(r)) {
    for (const { site, m } of missions) {
      const pool = m.objectif === 'gagner' ? sc.won : sc.placed.filter(b => !sc.won.includes(b));
      if (!pool.some(b => betMeetsMission(data, b, site, m))) return false;
    }
  }
  return true;
}

// « Mission ou remboursé », issues max. par site (v7.24.0) : un site a-t-il plus d'issues
// (sélections distinctes) dont un pari remplit une de ses missions obligatoires Gagner / Perdre
// que opts.maxMissionIssuesPerSite ? Ex. 1X2 avec X et 2 sur OlyBet, tous deux à la mission :
// 2 issues, refusé avec un maximum de 1 (promo limitée à une issue par match).
function missionIssuesOverLimit(data: any, r: CoveringSetResult, opts: EngineOpts): boolean {
  const max = opts.maxMissionIssuesPerSite ?? 0;
  if (!(max > 0) || opts.betType !== 'cash') return false;
  for (const [site, cfg] of Object.entries(opts.sites)) {
    const ms = cfg.missions.filter(m => m.importance === 'obligatoire' && (m.objectif === 'gagner' || m.objectif === 'perdre'));
    if (!ms.length) continue;
    const issues = new Set<string | LegRef[]>();
    for (const b of r.bets) if (ms.some(m => betMeetsMission(data, b, site, m))) issues.add(r.timing === 'simult' ? b.legs : betIssueKey(b));
    if (issues.size > max) return true;
  }
  return false;
}

// Résultat « ou remboursé » au-delà du maximum d'issues par site : à écarter. `g` : étiquette
// déjà calculée (isMissionGuaranteed).
function breaksIssueLimit(data: any, r: CoveringSetResult, opts: EngineOpts, g = isMissionGuaranteed(data, r, opts)): boolean {
  return g === false && missionIssuesOverLimit(data, r, opts);
}

// Étiquette chaque résultat (missionGuaranteed) et écarte les catégories non cochées.
function filterMissionCoverage(data: any, results: AllResults, opts: EngineOpts): AllResults {
  const keepG = opts.allowMissionGuaranteed !== false;
  const keepC = opts.allowMissionConditional !== false;
  const out: AllResults = [];
  for (const r of results) {
    const g = isMissionGuaranteed(data, r, opts);
    if (g !== undefined) {
      if (g ? !keepG : !keepC) continue;
      if (breaksIssueLimit(data, r, opts, g)) continue;
      r.missionGuaranteed = g;
    }
    out.push(r);
  }
  return out;
}

// ===== EVENT SCORING / SELECTION =====

// Les matchs retenus ne servent qu'aux combinés simultanés : notés sur leurs ensembles de
// couverture combinables (getComboCoverSets), sans exchange (pas de combinés).
function comboSideOdds(data: any, eventKey: string, legs: LegRef[], site: string): number {
  const val = data[eventKey]?.markets?.[legs[0].marketName]?.[legs[0].outcomeName]?.[site];
  if (val == null || isExchange(val)) return 0;
  return legGroupOdds(data, legs, site) ?? 0;
}

// Note uni-site : toutes les issues sur un même site (le meilleur des sites notés).
function scoreEventUni(data: any, eventKey: string, sites: string[], opts: EngineOpts): number {
  let best = 0;
  for (const site of sites) {
    for (const coverSet of getComboCoverSets(data, eventKey, opts)) {
      const odds = coverSet.map(lg => comboSideOdds(data, eventKey, lg, site));
      if (odds.some(o => o <= 1)) continue;
      const r = opts.betType === 'fb'
        ? 1 / odds.reduce((s, o) => s + 1 / (o - 1), 0)
        : 1 / odds.reduce((s, o) => s + 1 / o, 0);
      if (r > best) best = r;
    }
  }
  return best;
}

// Note multi-sites (C6, v7.15.0) : chaque issue sur un site obligatoire ou sur le meilleur autre
// site, au moins une sur un site obligatoire. Freebet : freebet sur les issues des sites
// obligatoires, cash ailleurs, taux = (1 − Σ 1/o cash) / Σ 1/(o − 1) freebet (cf. makeSimultResult).
function scoreEventMulti(data: any, eventKey: string, oblig: string[], others: string[], opts: EngineOpts): number {
  const fb = opts.betType === 'fb';
  const bestOdds = (sites: string[], lg: LegRef[]) => sites.reduce((m, s) => Math.max(m, comboSideOdds(data, eventKey, lg, s)), 0);
  let best = 0;
  for (const cs of getComboCoverSets(data, eventKey, opts)) {
    const oO = cs.map(lg => bestOdds(oblig, lg));
    const oX = cs.map(lg => bestOdds(others, lg));
    for (let mask = 1; mask < (1 << cs.length); mask++) {
      let alpha = 0, beta = 0, ok = true;
      for (let i = 0; i < cs.length && ok; i++) {
        const onOblig = (mask >> i) & 1;
        const o = onOblig ? oO[i] : oX[i];
        if (!(o > 1)) { ok = false; break; }
        if (fb && onOblig) beta += 1 / (o - 1); else alpha += 1 / o;
      }
      if (!ok) continue;
      const r = fb ? (1 - alpha) / beta : 1 / alpha;
      if (r > best) best = r;
    }
  }
  return best;
}

// Les TOP_EVENTS matchs des combinés simultanés : pris alternativement dans le classement
// uni-site et dans le classement multi-sites (selon les placements cochés), pour qu'un match
// intéressant seulement en multi-sites puisse être combiné (C6).
function getTopEvents(data: any, opts: EngineOpts): string[] {
  const obligSites = getObligatorySites(opts);
  const allSites = Object.keys(opts.sites).length > 0 ? Object.keys(opts.sites) : collectSites(data);
  const oblig = obligSites.length > 0 ? obligSites : allSites;
  const others = allSites.filter(s => !oblig.includes(s));
  const keys = Object.keys(data);
  const ranking = (score: (ek: string) => number) => keys
    .map(ek => ({ ek, score: score(ek) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(x => x.ek);
  const lists: string[][] = [];
  if (opts.allowUni) lists.push(ranking(ek => scoreEventUni(data, ek, oblig, opts)));
  if (opts.allowMulti) lists.push(ranking(ek => scoreEventMulti(data, ek, oblig, others, opts)));
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < TOP_EVENTS && lists.some(l => i < l.length); i++) {
    for (const l of lists) {
      const ek = l[i];
      if (ek && !seen.has(ek) && out.length < TOP_EVENTS) { seen.add(ek); out.push(ek); }
    }
  }
  return out;
}

// ===== SIMULT COMPUTATION =====

// Build a CoveringSetResult for a simultaneous covering set with explicit site per group
// ===== COMPLÉMENT AU MEILLEUR SITE (Cash, v7.20.0) =====

interface SplitAlt { site: string; info: LegGroupInfo; stake: number }
interface SplitResult { stakes: number[]; alts: (SplitAlt | null)[]; profit: number; rate: number }

// Un pari principal misé au-delà du minimum que demande sa mission n'a besoin que de ce minimum
// sur le site obligatoire ; le reste de la mise de l'issue rapporte plus sur un site non
// obligatoire mieux coté (ex. Betclic Nul 2,60 × 5 € + PIWIx Nul 2,80 pour compléter, plutôt
// que Betclic Nul × 5,88 €). Mêmes objectifs que makeSimultResult, recalculés par programme
// linéaire avec, par issue, le pari principal (≥ son minimum) et son complément :
//   - issues « fixes » (couvertures en Gagner, principaux en Perdre) : retour = total misé (0 €) ;
//   - autres issues (toutes en Miser) : même résultat P, maximisé ;
//   - total misé au plus celui du calcul sans complément (borne le programme si P > 0).
// Minimum d'un pari principal : la plus exigeante des contraintes de montant qui le visent (mise
// min., profit net min. = mise × (cote − 1), profit brut = mise × cote). Mise totale : pas de
// complément (la contrainte porte sur tous les paris). null : pas de complément utile
// (pas de surplus, pas de site mieux coté, gain < SPLIT_MIN_GAIN).
const SPLIT_MIN_GAIN = 0.01;

function splitSurplus(
  data: any,
  betsLegsArray: LegRef[][],
  sitePerGroup: string[],
  groupInfos: LegGroupInfo[],
  odds: number[],
  stakes0: number[],
  profit0: number,
  isPrincipal: boolean[],
  fixedIdxs: number[] | null,
  obligSites: Set<string>,
  opts: EngineOpts,
): SplitResult | null {
  const n = betsLegsArray.length;
  const constraints = amountConstraints(opts);
  if (constraints.some(c => c.mode === 'mise_totale')) return null;

  const minStake = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (!isPrincipal[i]) continue;
    for (const c of constraints) {
      if (c.site && c.site !== sitePerGroup[i]) continue;
      const m = c.mode === 'mise_min_par_pari' ? c.amount
        : c.mode === 'profit_net_min' ? c.amount / (odds[i] - 1)
        : c.amount / odds[i]; // profit_brut
      if (m > minStake[i]) minStake[i] = m;
    }
  }

  // Complément possible : pari principal avec un minimum et un surplus, site non obligatoire
  // mieux coté (cote nette) pour la même sélection.
  const cand: ({ site: string; info: LegGroupInfo } | null)[] = new Array(n).fill(null);
  let any = false;
  for (let i = 0; i < n; i++) {
    if (!isPrincipal[i] || groupInfos[i].isLay || !(minStake[i] > 0) || stakes0[i] - minStake[i] < SPLIT_MIN_GAIN) continue;
    let best: { site: string; info: LegGroupInfo } | null = null;
    for (const s of Object.keys(opts.sites)) {
      if (obligSites.has(s) || s === sitePerGroup[i]) continue;
      const info = legGroupInfo(data, betsLegsArray[i], s);
      if (!info || info.isLay || info.effOdds <= odds[i] * (1 + 1e-9)) continue;
      if (!best || info.effOdds > best.info.effOdds) best = { site: s, info };
    }
    if (best) { cand[i] = best; any = true; }
  }
  if (!any) return null;

  // Variables : x'_i = mise du pari i − son minimum, y_i = complément, P = Pp − Pn.
  let nv = n;
  const yIdx = cand.map(c => (c ? nv++ : -1));
  const iPp = nv++, iPn = nv++;
  const sumL = minStake.reduce((s, v) => s + v, 0);
  const S0 = stakes0.reduce((s, v) => s + v, 0);
  const rows: LPRow[] = [];
  for (let i = 0; i < n; i++) {
    // Issue i : retour − total misé = P (ou 0 pour une issue fixe).
    const coef = new Array<number>(nv).fill(0);
    for (let j = 0; j < n; j++) {
      coef[j] = -1;
      if (yIdx[j] >= 0) coef[yIdx[j]] = -1;
    }
    coef[i] += odds[i];
    if (yIdx[i] >= 0) coef[yIdx[i]] += cand[i]!.info.effOdds;
    if (fixedIdxs === null || !fixedIdxs.includes(i)) { coef[iPp] = -1; coef[iPn] = 1; }
    let rhs = sumL - odds[i] * minStake[i];
    if (rhs < 0) { for (let j = 0; j < nv; j++) coef[j] = -coef[j]; rhs = -rhs; }
    rows.push({ coef, rhs, eq: true });
  }
  const cap = new Array<number>(nv).fill(0);
  for (let j = 0; j < nv; j++) if (j !== iPp && j !== iPn) cap[j] = 1;
  rows.push({ coef: cap, rhs: Math.max(0, S0 - sumL), eq: false });
  const c = new Array<number>(nv).fill(0);
  c[iPp] = 1; c[iPn] = -1;

  const x = solveLP(c, rows);
  if (!x) return null;
  const profit = x[iPp] - x[iPn];
  if (!(profit >= profit0 + SPLIT_MIN_GAIN)) return null;

  const stakes = minStake.map((m, i) => m + x[i]);
  const alts: (SplitAlt | null)[] = cand.map((cd, i) => {
    const y = cd ? x[yIdx[i]] : 0;
    return cd && y > 1e-9 * Math.max(1, S0) ? { ...cd, stake: y } : null;
  });
  if (!alts.some(a => a)) return null;
  // Taux comme sans complément (1 / Σ 1/cote), avec la cote équivalente de chaque issue :
  // retour / mise de l'issue.
  let inv = 0;
  for (let i = 0; i < n; i++) {
    const a = alts[i];
    const st = stakes[i] + (a ? a.stake : 0);
    const ret = stakes[i] * odds[i] + (a ? a.stake * a.info.effOdds : 0);
    if (!(st > 0) || !(ret > 0)) return null;
    inv += st / ret;
  }
  return { stakes, alts, profit, rate: 1 / inv };
}

function makeSimultResult(
  data: any,
  betsLegsArray: LegRef[][],
  eventKeys: string[],
  symmetry: 'sym' | 'asym' | 'asym-light',
  sitePerGroup: string[],
  opts: EngineOpts,
  boostedIdx: number | null = null,
  // Freebet : pari d'un site en priorité 1 joué en cash (mission de ce site, cf. fin de fonction)
  forcedCashIdx: number | null = null,
  // Cash : complément d'un pari principal sur un autre site mieux coté (cf. splitSurplus)
  allowSplit = false,
  // Cash Gagner / Perdre : les paris qui rempliraient la mission avec une cote affichée
  // ≥ demoteFrom sont traités en couverture (« Mission ou remboursé », cf. simultDemotions).
  demoteFrom: number | null = null,
): CoveringSetResult | null {
  const n = betsLegsArray.length;
  const sitePerGroupIn = sitePerGroup;
  const groupInfos: LegGroupInfo[] = [];
  const oddsPerGroup: number[] = []; // effective odds (for dutching math, boostée si applicable)
  const oddsPerGroupBase: number[] = []; // effective odds non boostées (pour calcul rateNoBoost)
  const displayOddsBase: number[] = []; // display odds non boostées
  const boostFactor = boostedIdx != null && opts.boostPct ? 1 + opts.boostPct / 100 : 1;

  for (let i = 0; i < n; i++) {
    const info = legGroupInfo(data, betsLegsArray[i], sitePerGroup[i]);
    if (!info) return null;
    groupInfos.push(info);
    oddsPerGroupBase.push(info.effOdds);
    displayOddsBase.push(info.displayOdds);
    if (i === boostedIdx) {
      // Boost sur gain net : o' = 1 + (o - 1) * (1 + boostPct/100)
      const effBoosted = 1 + (info.effOdds - 1) * boostFactor;
      oddsPerGroup.push(effBoosted);
    } else {
      oddsPerGroup.push(info.effOdds);
    }
  }

  // Boost uniquement valide sur un pari placé sur le site de boost (= site principal).
  if (boostedIdx != null) {
    if (!opts.boostSite || sitePerGroup[boostedIdx] !== opts.boostSite) return null;
    // Pas de boost sur un Lay (non pertinent pour l'offre de boost cote).
    if (groupInfos[boostedIdx].isLay) return null;
  }

  // Apply coteMin / coteMax to obligatory sites' bets
  const obligSites = new Set(getObligatorySites(opts));
  for (let i = 0; i < n; i++) {
    const isOblig = obligSites.size === 0 || obligSites.has(sitePerGroup[i]);
    // Un Lay ne sert qu'à couvrir : jamais soumis aux cotes min. / max. (C3, v7.13.0).
    if (!isOblig || groupInfos[i].isLay) continue;
    // Compare against displayOdds (the user-visible odds, gross).
    if (opts.coteMin > 0 && groupInfos[i].displayOdds < opts.coteMin) return null;
    if (aboveCoteMax(groupInfos[i].displayOdds, opts)) return null;
  }

  // Lay groups cannot be on freebet (P1) sites — fb on exchange Lay is nonsense.
  for (let i = 0; i < n; i++) {
    if (groupInfos[i].isLay && obligSites.has(sitePerGroup[i]) && opts.betType === 'fb') return null;
  }

  let profit: number, rate: number, totalCash: number;
  const bets: BetDetail[] = [];
  const complements: BetDetail[] = []; // Cash : compléments au meilleur site (cf. splitSurplus)

  if (opts.betType === 'fb') {
    // A bet is "freebet" if placed on an obligatory (P1) site, otherwise it's a cash cover.
    // Mixed dutch formula: α = Σ(1/o) for cash bets, β = Σ(1/(o-1)) for fb bets
    // T = FB_total / β → fb stake_i = T/(o_i-1), cash stake_i = T/o_i
    // profit = T*(1-α) - 0 = FB_total*(1-α)/β  (all pocket costs are cash stakes only)
    const isFbBet = oddsPerGroup.map((_, i) => i !== forcedCashIdx && !groupInfos[i].isLay && (obligSites.size === 0 || obligSites.has(sitePerGroup[i])));

    // coteMinParSelection : comme en Cash pour les paris principaux, chaque sélection
    // d'un combiné freebet doit atteindre le minimum (les couvertures cash sont libres).
    if (opts.coteMinParSelection > 0) {
      for (let i = 0; i < n; i++) {
        if (!isFbBet[i] || betsLegsArray[i].length <= 1) continue;
        for (const lr of betsLegsArray[i]) {
          const val = data[lr.eventKey]?.markets?.[lr.marketName]?.[lr.outcomeName]?.[sitePerGroup[i]];
          const o = getBackOddsGross(val);
          if (!o || o < opts.coteMinParSelection) return null;
        }
      }
    }
    let alpha = oddsPerGroup.reduce((s, o, i) => isFbBet[i] ? s : s + 1 / o, 0);
    const beta  = oddsPerGroup.reduce((s, o, i) => isFbBet[i] ? s + 1 / (o - 1) : s, 0);
    if (!isFinite(beta) || beta <= 0) return null;
    rate = (1 - alpha) / beta;
    if (!isFinite(rate) || rate <= 0) return null;

    const p1Sites = [...obligSites];
    let totalFB = p1Sites.reduce((s, site) => s + (opts.sites[site]?.freebetAmount ?? 0), 0);
    if (totalFB <= 0) totalFB = opts.amount;

    // Scale for amountMode
    if (opts.amountMode === 'mise_min_par_pari') {
      const fbOdds = oddsPerGroup.filter((_, i) => isFbBet[i]);
      if (fbOdds.length) {
        const needed = opts.amount * Math.max(...fbOdds.map(o => o - 1)) * beta;
        if (needed > totalFB) totalFB = needed;
      }
    } else if (opts.amountMode === 'profit_net_min') {
      // Gain net d'un freebet gagnant = mise × (cote − 1) = T, le même pour tous.
      if (totalFB / beta < opts.amount) totalFB = opts.amount * beta;
    } else if (opts.amountMode === 'profit_brut') {
      // min gross return = T (cash bets return exactly T if they win)
      const T0 = totalFB / beta;
      if (T0 < opts.amount) totalFB = opts.amount * beta;
    }

    const T = totalFB / beta;

    // Priorité 2 (« Pour compléter ») : une couverture peut passer en freebet sur un site en
    // priorité 2 (mise T/(o2−1), plus de cash). But : le meilleur taux de conversion global,
    // profit / (freebets priorité 1 + freebets priorité 2 utilisés). T reste fixé par la
    // priorité 1. Une couverture passe en freebet si son taux marginal (o2−1)/o_cash dépasse
    // le taux courant : essais du meilleur au moins bon, freebet de chaque site plafonné.
    const fb2 = new Array<boolean>(n).fill(false);
    let beta2 = 0;
    if (obligSites.size > 0 && opts.allowMulti) {
      const p2Sites = Object.entries(opts.sites)
        .filter(([s, c]) => c.freebetPriority === 2 && c.freebetAmount > 0 && !obligSites.has(s))
        .map(([s]) => s);
      const candidates: { i: number; site: string; info: LegGroupInfo; ratio: number }[] = [];
      if (p2Sites.length) for (let i = 0; i < n; i++) {
        if (isFbBet[i] || betsLegsArray[i].some(l => l.betType === 'Lay')) continue;
        let best: { site: string; info: LegGroupInfo } | null = null;
        for (const s of p2Sites) {
          const info = legGroupInfo(data, betsLegsArray[i], s);
          if (!info || info.isLay || info.effOdds <= 1) continue;
          if (!best || info.effOdds > best.info.effOdds) best = { site: s, info };
        }
        if (best) candidates.push({ i, ...best, ratio: (best.info.effOdds - 1) / oddsPerGroup[i] });
      }
      candidates.sort((a, b) => b.ratio - a.ratio);
      const used: Record<string, number> = {};
      for (const c of candidates) {
        const cost = 1 / (c.info.effOdds - 1);
        const a2 = alpha - 1 / oddsPerGroup[c.i];
        if ((1 - a2) / (beta + beta2 + cost) <= (1 - alpha) / (beta + beta2)) break;
        const fbUsed = (used[c.site] ?? 0) + T * cost;
        if (fbUsed > opts.sites[c.site].freebetAmount * (1 + 1e-9)) continue; // plafond du site
        used[c.site] = fbUsed;
        fb2[c.i] = true;
        alpha = a2;
        beta2 += cost;
        sitePerGroup = sitePerGroup.slice();
        sitePerGroup[c.i] = c.site;
        groupInfos[c.i] = c.info;
        oddsPerGroup[c.i] = c.info.effOdds;
      }
    }

    profit = T * (1 - alpha);
    rate = profit / (T * (beta + beta2)); // = (1 − α) / β sans priorité 2

    for (let i = 0; i < n; i++) {
      const isFb = isFbBet[i] || fb2[i];
      const stake = isFb ? T / (oddsPerGroup[i] - 1) : T / oddsPerGroup[i];
      bets.push({
        legs: betsLegsArray[i],
        site: sitePerGroup[i],
        odds: groupInfos[i].displayOdds,
        stake,
        betType: isFb ? 'fb' : 'cash',
        role: isFbBet[i] || i === forcedCashIdx ? 'principal' : 'cover',
      });
    }
    patchLayBets(bets, groupInfos);
    totalCash = bets.reduce((s, b) => s + (b.betType === 'cash' ? (b.liability ?? b.stake) : 0), 0);
  } else {
    // Cash mode
    const sumInv = oddsPerGroup.reduce((s, o) => s + 1 / o, 0);
    if (!isFinite(sumInv) || sumInv <= 0) return null;
    rate = 1 / sumInv; // return rate

    // Classify each group as principal (satisfait au moins une mission obligatoire
    // du site sur ses critères indépendants de la mise — nbCombinesMin, coteMin,
    // coteMinParSelection) ou cover (sinon). On ne se contente plus du site
    // obligatoire : un pari sur le site oblig. qui ne remplit pas les critères de
    // la mission doit être traité comme cover pour rembourser totalStake en cas de
    // victoire (objectif gagner) ou pour absorber la perte (objectif perdre).
    const groupSatisfiesOblig = (i: number): boolean => {
      const site = sitePerGroup[i];
      const cfg = opts.sites[site];
      if (!cfg) return false;
      if (groupInfos[i].isLay) return false; // un Lay ne compte pour aucune mission (C3)
      const legCount = betsLegsArray[i].length;
      const dispOdds = groupInfos[i].displayOdds;
      for (const m of cfg.missions) {
        if (m.importance !== 'obligatoire') continue;
        if ((m.nbCombinesMin || 1) > legCount) continue;
        if (m.parisPerso && !betsLegsArray[i].every(lg => isPersoMarket(lg.marketName))) continue;
        if (m.coteMin > 0 && dispOdds < m.coteMin) continue;
        if (m.coteMinParSelection > 0 && legCount > 1) {
          let ok = true;
          for (const lg of betsLegsArray[i]) {
            const val = data[lg.eventKey]?.markets?.[lg.marketName]?.[lg.outcomeName]?.[site];
            const o = getBackOddsGross(val);
            if (!o || o < m.coteMinParSelection) { ok = false; break; }
          }
          if (!ok) continue;
        }
        return true;
      }
      return false;
    };
    const demoted = (i: number) => demoteFrom != null && i !== boostedIdx && !groupInfos[i].isLay
      && groupInfos[i].displayOdds >= demoteFrom - 1e-9;
    const isObligGroup = betsLegsArray.map((_, i) =>
      obligSites.size === 0 ? true : (obligSites.has(sitePerGroup[i]) && groupSatisfiesOblig(i) && !demoted(i))
    );
    // Rétrogradation sans paris principaux restants : rien à calculer.
    if (demoteFrom != null && !isObligGroup.some(Boolean)) return null;
    const principalIdxs = betsLegsArray.map((_, i) => i).filter(i => isObligGroup[i]);
    const coverIdxs = betsLegsArray.map((_, i) => i).filter(i => !isObligGroup[i]);

    // coteMinParSelection applies only to principal-site multi-leg groups.
    // (Covers on other sites are unconstrained.) For Lay groups it's irrelevant
    // since Lay groups are single-leg.
    if (opts.coteMinParSelection > 0) {
      for (const i of principalIdxs) {
        const legRefs = betsLegsArray[i];
        if (legRefs.length <= 1 || groupInfos[i].isLay) continue;
        for (const lr of legRefs) {
          const val = data[lr.eventKey]?.markets?.[lr.marketName]?.[lr.outcomeName]?.[sitePerGroup[i]];
          const o = getBackOddsGross(val);
          if (!o || o < opts.coteMinParSelection) return null;
        }
      }
    }

    const obj = opts.cashObjective;
    // Asymmetric gagner / perdre in simult:
    //   - 'gagner': covers are "fixed" (stake = T/o so cover-win gross return = T,
    //     net = 0 break-even). Principal stakes are dutched to fill remaining budget.
    //     → loss on principal-win (= T × (dutchK − 1), negative for covering sets).
    //   - 'perdre': principals are "fixed" (principal-win gross return = T, net = 0).
    //     Covers are dutched. → loss on cover-win.
    //   - 'miser' (or uni-side: only principal OR only cover): standard Dutch on all
    //     groups, profit invariant across outcomes.
    let fixedIdxs: number[] | null = null;
    let dutchIdxs: number[] = [];
    if (principalIdxs.length > 0 && coverIdxs.length > 0 && (obj === 'perdre' || obj === 'gagner')) {
      fixedIdxs = obj === 'perdre' ? principalIdxs : coverIdxs;
      dutchIdxs = obj === 'perdre' ? coverIdxs : principalIdxs;
    }

    // Per-unit stakes (with totalStake = 1).
    let baseStakes: number[];
    let dutchK: number; // gain per unit totalStake when a dutched group wins
    if (fixedIdxs === null) {
      baseStakes = oddsPerGroup.map(o => rate / o);
      dutchK = rate;
    } else {
      const sumFixedInv = fixedIdxs.reduce((s, i) => s + 1 / oddsPerGroup[i], 0);
      if (sumFixedInv >= 1) return null; // covers (or principals) saturate the budget
      const sumDutchInv = dutchIdxs.reduce((s, i) => s + 1 / oddsPerGroup[i], 0);
      if (sumDutchInv <= 0) return null;
      const rateDutch = 1 / sumDutchInv;
      const dutchFraction = 1 - sumFixedInv;
      dutchK = dutchFraction * rateDutch;
      baseStakes = oddsPerGroup.map((o, i) => fixedIdxs!.includes(i) ? 1 / o : dutchK / o);
    }

    // amountMode applied only to principal-site bets.
    const principalOrAll = principalIdxs.length > 0 ? principalIdxs : oddsPerGroup.map((_, i) => i);
    // Échelle exigée par une contrainte ; null = impossible. Une contrainte limitée à un
    // site ne porte que sur ses paris principaux (ignorée s'il n'y en a aucun).
    const scaleFor = (c: AmountConstraint): number | null | 'skip' => {
      const constraintIdxs = c.site ? principalOrAll.filter(i => sitePerGroup[i] === c.site) : principalOrAll;
      if (!constraintIdxs.length) return 'skip';
      const constraintBase = constraintIdxs.map(i => baseStakes[i]);
      if (c.mode === 'mise_totale') {
        const sumP = constraintBase.reduce((s, v) => s + v, 0);
        return sumP > 0 ? c.amount / sumP : null;
      }
      if (c.mode === 'mise_min_par_pari') {
        // En mode boost + mise_min_par_pari : la mise de référence est celle du pari boosté
        // (le user veut "au moins opts.amount sur le pari boosté", les autres peuvent varier).
        const anchor = (boostedIdx != null) ? baseStakes[boostedIdx] : Math.min(...constraintBase);
        return isFinite(anchor) && anchor > 0 ? c.amount / anchor : null;
      }
      if (c.mode === 'profit_brut') {
        // Gross gain quand le groupe "dutch" (= principal pour gagner, cover pour perdre,
        // tous pour miser) gagne, par unité totalStake.
        let factor: number;
        if (fixedIdxs === null) factor = rate;
        else if (obj === 'perdre') factor = 1;
        else factor = dutchK;
        return factor > 0 ? c.amount / factor : null;
      }
      // profit_net_min (spécification) : le gain net de chaque pari concerné quand il gagne,
      // mise × (cote − 1) (Lay : engagement × (cote effective − 1)), atteint le montant ;
      // le plus petit fixe l'échelle.
      const minNet = Math.min(...constraintIdxs.map(i => baseStakes[i] * (oddsPerGroup[i] - 1)));
      return minNet > 0 ? c.amount / minNet : null;
    };
    // Toutes les contraintes doivent être tenues : la plus exigeante fixe l'échelle.
    let scale = 0;
    for (const c of amountConstraints(opts)) {
      const sc = scaleFor(c);
      if (sc === 'skip') continue;
      if (sc === null || !isFinite(sc) || sc <= 0) return null;
      scale = Math.max(scale, sc);
    }
    if (!isFinite(scale) || scale <= 0) return null;

    let stakes = baseStakes.map(s => s * scale);
    profit = (dutchK - 1) * scale; // loss sur l'outcome où un groupe dutched gagne

    // Complément au meilleur site (v7.20.0) : un pari principal misé au-delà du minimum de
    // mission n'y garde que ce minimum, le reste va sur un site non obligatoire mieux coté.
    const split = allowSplit && boostedIdx == null && obligSites.size > 0 && principalIdxs.length > 0
      ? splitSurplus(data, betsLegsArray, sitePerGroup, groupInfos, oddsPerGroup, stakes, profit,
          isObligGroup, fixedIdxs, obligSites, opts)
      : null;
    if (split) {
      stakes = split.stakes;
      profit = split.profit;
      rate = split.rate;
    }

    const betInfos: LegGroupInfo[] = [];
    for (let i = 0; i < n; i++) {
      const dispBase = groupInfos[i].displayOdds;
      const isBoosted = i === boostedIdx;
      const dispOdds = isBoosted ? 1 + (dispBase - 1) * boostFactor : dispBase;
      bets.push({
        legs: betsLegsArray[i],
        site: sitePerGroup[i],
        odds: dispOdds,
        stake: stakes[i],
        betType: 'cash',
        role: isObligGroup[i] ? 'principal' : 'cover',
        ...(isBoosted ? { boosted: true, oddsBase: dispBase } : {}),
      });
      betInfos.push(groupInfos[i]);
      // Complément juste après son pari principal (même sélection, regroupés par issue).
      const alt = split?.alts[i];
      if (alt) {
        const cb: BetDetail = { legs: betsLegsArray[i], site: alt.site, odds: alt.info.displayOdds, stake: alt.stake, betType: 'cash', role: 'cover' };
        bets.push(cb);
        complements.push(cb);
        betInfos.push(alt.info);
      }
    }
    patchLayBets(bets, betInfos);
    totalCash = bets.reduce((s, b) => s + (b.liability ?? b.stake), 0);
  }

  // Mises minimales par site (v7.24.0). Un complément sous le minimum de son site (souvent quelques
  // centimes) : le calcul sans complément, plutôt que tout multiplier. Sinon toutes les mises sont
  // relevées du même facteur, sauf montant total imposé (résultat écarté).
  const fMin = minStakeFactor(bets, opts);
  if (fMin > 1) {
    if (minStakeFactor(complements, opts) > 1) return makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroupIn, opts, boostedIdx, forcedCashIdx, false, demoteFrom);
    if (!stakesScalable(opts)) return null;
    for (const b of bets) {
      b.stake *= fMin;
      if (b.liability != null) b.liability *= fMin;
    }
    profit *= fMin;
    totalCash *= fMin;
  }

  const { satisfiedMissions, obligatoryOk } = checkAllMissions(data, bets, opts);
  // Complément qui fait passer un pari sous le montant de sa mission (montant de la mission
  // supérieur à la contrainte de montant) : le calcul sans complément.
  if (!obligatoryOk && bets.length > n) return makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroupIn, opts, boostedIdx, forcedCashIdx, false, demoteFrom);
  if (!obligatoryOk) {
    // Freebet, mission obligatoire non remplie sur un site en priorité 1 : ses paris y sont
    // tous en freebet, qui ne compte pas pour une mission. Variantes avec un de ces paris joué
    // en cash ; la meilleure (taux de conversion) qui remplit les missions.
    if (opts.betType !== 'fb' || forcedCashIdx !== null || boostedIdx !== null) return null;
    const missing = (s: string) => (opts.sites[s]?.missions ?? []).some(m => m.importance === 'obligatoire' && !satisfiedMissions.includes(m.id));
    let best: CoveringSetResult | null = null;
    for (let i = 0; i < n; i++) {
      const s = sitePerGroupIn[i];
      if (!obligSites.has(s) || !missing(s)) continue;
      const r = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroupIn, opts, null, i);
      if (r && (!best || r.rate > best.rate)) best = r;
    }
    return best;
  }

  const uniqueSites = new Set(bets.map(b => b.site));
  const placement: 'uni' | 'multi' = uniqueSites.size === 1 ? 'uni' : 'multi';

  // Comparatif "sans boost" : rejoue le même cover set sans boost pour avoir profit/rate
  // de référence. Mêmes paramètres (sites, amount, mode) sauf boostedIdx=null.
  let profitNoBoost: number | undefined;
  let rateNoBoost: number | undefined;
  if (boostedIdx != null) {
    const ref = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroup, opts, null, null, false, demoteFrom);
    if (ref) { profitNoBoost = ref.profit; rateNoBoost = ref.rate; }
  }

  return {
    timing: 'simult',
    placement,
    symmetry,
    bets,
    eventKeys,
    nMatches: eventKeys.length,
    profit,
    rate,
    totalCash,
    satisfiedMissions,
    ...(profitNoBoost !== undefined ? { profitNoBoost, rateNoBoost } : {}),
  };
}

// ===== PLUSIEURS SITES EN PRIORITÉ 1 (Freebet) =====

// Programme linéaire : maximiser c·x avec x ≥ 0 et, pour chaque ligne, coef·x ≤ rhs
// (ou = rhs si eq), rhs ≥ 0. Simplexe en deux phases, règle de Bland (pas de cyclage).
// Petits problèmes seulement (quelques dizaines de variables). null = impossible.
interface LPRow { coef: number[]; rhs: number; eq: boolean }

function solveLP(c: number[], rows: LPRow[]): number[] | null {
  const EPS = 1e-9;
  const nVar = c.length, m = rows.length;
  const nSlack = rows.filter(r => !r.eq).length;
  const nArt = m - nSlack;
  const nCol = nVar + nSlack + nArt; // + colonne RHS
  const T: number[][] = [];
  const basis: number[] = [];
  let si = nVar, ai = nVar + nSlack;
  for (const r of rows) {
    const row = new Array(nCol + 1).fill(0);
    for (let j = 0; j < nVar; j++) row[j] = r.coef[j] ?? 0;
    row[nCol] = r.rhs;
    if (r.eq) { row[ai] = 1; basis.push(ai++); } else { row[si] = 1; basis.push(si++); }
    T.push(row);
  }
  const isArt = (j: number) => j >= nVar + nSlack;

  const pivot = (pr: number, pc: number) => {
    const p = T[pr][pc];
    for (let j = 0; j <= nCol; j++) T[pr][j] /= p;
    for (let i = 0; i < m; i++) {
      if (i === pr) continue;
      const f = T[i][pc];
      if (Math.abs(f) < 1e-15) continue;
      for (let j = 0; j <= nCol; j++) T[i][j] -= f * T[pr][j];
    }
    basis[pr] = pc;
  };

  const run = (cost: number[], allowed: (j: number) => boolean): boolean => {
    for (let iter = 0; iter < 1000; iter++) {
      let enter = -1;
      for (let j = 0; j < nCol; j++) {
        if (!allowed(j) || basis.includes(j)) continue;
        let rc = cost[j];
        for (let i = 0; i < m; i++) rc -= cost[basis[i]] * T[i][j];
        if (rc > EPS) { enter = j; break; }
      }
      if (enter < 0) return true;
      let leave = -1, best = Infinity;
      for (let i = 0; i < m; i++) {
        if (T[i][enter] <= EPS) continue;
        const ratio = T[i][nCol] / T[i][enter];
        if (ratio < best - EPS || (Math.abs(ratio - best) <= EPS && basis[i] < basis[leave])) { best = ratio; leave = i; }
      }
      if (leave < 0) return false; // non borné
      pivot(leave, enter);
    }
    return false;
  };

  // Phase 1 : annuler les variables artificielles.
  if (nArt > 0) {
    const cost1 = Array.from({ length: nCol }, (_, j) => isArt(j) ? -1 : 0);
    if (!run(cost1, () => true)) return null;
    for (let i = 0; i < m; i++) if (isArt(basis[i]) && T[i][nCol] > 1e-7) return null; // impossible
    // Artificielles restées dans la base à 0 : les sortir si possible.
    for (let i = 0; i < m; i++) {
      if (!isArt(basis[i])) continue;
      const j = Array.from({ length: nVar + nSlack }, (_, k) => k).find(k => Math.abs(T[i][k]) > EPS && !basis.includes(k));
      if (j !== undefined) pivot(i, j);
    }
  }
  // Phase 2.
  const cost2 = Array.from({ length: nCol }, (_, j) => j < nVar ? c[j] : 0);
  if (!run(cost2, j => !isArt(j))) return null;
  const x = new Array(nVar).fill(0);
  for (let i = 0; i < m; i++) if (basis[i] < nVar) x[basis[i]] = T[i][nCol];
  return x;
}

// Freebet avec plusieurs sites en priorité 1 : chaque freebet joué en entier (spécification :
// A 10 €, B 15 € → paris freebet totalisant 10 € sur A et 15 € sur B). Une issue peut être
// jouée en freebet sur un ou plusieurs de ces sites, et complétée en cash sur un autre site
// (meilleure cote) ; toutes les issues rapportent T.
// Programme linéaire, en « retour » P[k][s] = mise freebet × (cote − 1) :
//   maximiser profit = T − Σ_k cash_k,  cash_k = (T − Σ_s P[k][s]) / cote cash_k
//   avec Σ_s P[k][s] ≤ T (= T sans cote cash), Σ_k P[k][s] / (cote[k][s] − 1) = freebet de s.
function makeMultiP1Result(
  data: any,
  betsLegsArray: LegRef[][],
  eventKeys: string[],
  symmetry: 'sym' | 'asym' | 'asym-light',
  opts: EngineOpts,
  p1Sites: string[],
): CoveringSetResult | null {
  const n = betsLegsArray.length;
  const p1 = new Set(p1Sites);
  const cashSites = Object.keys(opts.sites).filter(s => !p1.has(s));

  // Options de chaque issue : freebet sur les sites en priorité 1, meilleure cote cash ailleurs.
  const fbOpts: { site: string; info: LegGroupInfo; v: number }[][] = [];
  const cashOpt: ({ site: string; info: LegGroupInfo } | null)[] = [];
  for (let k = 0; k < n; k++) {
    const legs = betsLegsArray[k];
    const fo: { site: string; info: LegGroupInfo; v: number }[] = [];
    if (!legs.some(l => l.betType === 'Lay')) for (const s of p1Sites) {
      const info = legGroupInfo(data, legs, s);
      if (!info || info.isLay || info.effOdds <= 1) continue;
      if (opts.coteMin > 0 && info.displayOdds < opts.coteMin) continue;
      if (aboveCoteMax(info.displayOdds, opts)) continue;
      if (opts.coteMinParSelection > 0 && legs.length > 1 && legs.some(lr => {
        const o = getBackOddsGross(data[lr.eventKey]?.markets?.[lr.marketName]?.[lr.outcomeName]?.[s]);
        return !o || o < opts.coteMinParSelection;
      })) continue;
      fo.push({ site: s, info, v: -1 });
    }
    let best: { site: string; info: LegGroupInfo } | null = null;
    for (const s of cashSites) {
      const info = legGroupInfo(data, legs, s);
      if (info && info.effOdds > 1 && (!best || info.effOdds > best.info.effOdds)) best = { site: s, info };
    }
    if (!fo.length && !best) return null;
    fbOpts.push(fo);
    cashOpt.push(best);
  }

  // Variables : P[k][s] (une par option freebet), puis T.
  let nv = 0;
  for (const fo of fbOpts) for (const o of fo) o.v = nv++;
  const iT = nv++;
  const c = new Array(nv).fill(0);
  c[iT] = 1;
  const rows: LPRow[] = [];
  for (let k = 0; k < n; k++) {
    const coef = new Array(nv).fill(0);
    for (const o of fbOpts[k]) coef[o.v] = 1;
    coef[iT] = -1;
    const cash = cashOpt[k];
    if (cash) {
      const w = 1 / cash.info.effOdds;
      c[iT] -= w;
      for (const o of fbOpts[k]) c[o.v] += w;
    }
    rows.push({ coef, rhs: 0, eq: !cash });
  }
  let tCap = 0;
  for (const s of p1Sites) {
    const amount = opts.sites[s].freebetAmount;
    const coef = new Array(nv).fill(0);
    let maxGain = 0;
    for (const fo of fbOpts) for (const o of fo) if (o.site === s) {
      coef[o.v] = 1 / (o.info.effOdds - 1);
      maxGain = Math.max(maxGain, o.info.effOdds - 1);
    }
    if (maxGain <= 0) return null; // ce site ne peut rien jouer dans cet ensemble de couverture
    rows.push({ coef, rhs: amount, eq: true });
    tCap += amount * maxGain;
  }
  // Borne de T (sinon non borné si les cotes cash forment un arbitrage).
  const capRow = new Array(nv).fill(0);
  capRow[iT] = 1;
  rows.push({ coef: capRow, rhs: tCap, eq: false });

  const x = solveLP(c, rows);
  if (!x) return null;
  const T = x[iT];
  if (!(T > 1e-9)) return null;

  const bets: BetDetail[] = [];
  const infos: LegGroupInfo[] = [];
  let cashTotal = 0;
  for (let k = 0; k < n; k++) {
    let paid = 0;
    for (const o of fbOpts[k]) {
      const p = x[o.v];
      if (p <= 1e-9) continue;
      paid += p;
      bets.push({ legs: betsLegsArray[k], site: o.site, odds: o.info.displayOdds, stake: p / (o.info.effOdds - 1), betType: 'fb', role: 'principal' });
      infos.push(o.info);
    }
    const rest = T - paid;
    const cash = cashOpt[k];
    if (rest > 1e-9 * Math.max(1, T)) {
      if (!cash) return null;
      const stake = rest / cash.info.effOdds;
      cashTotal += stake;
      bets.push({ legs: betsLegsArray[k], site: cash.site, odds: cash.info.displayOdds, stake, betType: 'cash', role: 'cover' });
      infos.push(cash.info);
    }
  }
  patchLayBets(bets, infos);
  // Freebets joués en entier : mises non relevables, un pari sous la mise minimale de son site
  // écarte le résultat (v7.24.0).
  if (minStakeFactor(bets, opts) > 1) return null;

  const { satisfiedMissions, obligatoryOk } = checkAllMissions(data, bets, opts);
  if (!obligatoryOk) return null;
  const profit = T - cashTotal;
  const fbTotal = p1Sites.reduce((s, site) => s + opts.sites[site].freebetAmount, 0);
  return {
    timing: 'simult',
    placement: new Set(bets.map(b => b.site)).size === 1 ? 'uni' : 'multi',
    symmetry,
    bets,
    eventKeys,
    nMatches: eventKeys.length,
    profit,
    rate: profit / fbTotal,
    totalCash: bets.reduce((s, b) => s + (b.betType === 'cash' ? (b.liability ?? b.stake) : 0), 0),
    satisfiedMissions,
  };
}

// Try all site assignments for a covering set
function trySimult(
  data: any,
  betsLegsArray: LegRef[][],
  eventKeys: string[],
  symmetry: 'sym' | 'asym' | 'asym-light',
  opts: EngineOpts,
  boostedIdx: number | null = null,
  // Répartition perdue d'avance (v7.31.0) : sa borne de profit (simultProfitBound) sous les
  // planchers de computeSimult, ou impossible. Ni son calcul ni ses variantes (rétrogradées,
  // complément).
  pruner?: SimultPruner,
): CoveringSetResult[] {
  const results: CoveringSetResult[] = [];
  const obligSites = getObligatorySites(opts);
  let boundCtx: Omit<BoundAssignment, 'sites'> | null = null;
  const hopelessAssign = (sitePerGroup: string[]): boolean => {
    if (!pruner) return false;
    if (!boundCtx) {
      const infos = new Map<string, (LegGroupInfo | null | undefined)[]>();
      const info = (k: number, site: string) => {
        let arr = infos.get(site);
        if (!arr) { arr = new Array(betsLegsArray.length); infos.set(site, arr); }
        if (arr[k] === undefined) arr[k] = legGroupInfo(data, betsLegsArray[k], site);
        return arr[k]!;
      };
      const compl: number[] = [];
      const complementOdds = (k: number) => {
        if (compl[k] === undefined) {
          let best = 0;
          for (const s of Object.keys(opts.sites)) {
            if (obligSites.includes(s)) continue;
            const i = info(k, s);
            if (i && !i.isLay && i.effOdds > best) best = i.effOdds;
          }
          compl[k] = best;
        }
        return compl[k];
      };
      boundCtx = { complementOdds, obligSites, info };
    }
    return pruner.skip(simultProfitBound(data, betsLegsArray, opts, { ...boundCtx, sites: sitePerGroup }, !pruner.hasFloor()));
  };
  const fbSites = getFreebetEligibleSites(opts);
  const allSites = Object.keys(opts.sites);
  // Freebet : sites à mission obligatoire sans priorité 1 (vide en Cash).
  const extraRequired = getRequiredSites(opts).filter(s => !obligSites.includes(s));

  // Place au moins un pari sur chaque site de extraRequired : la couverture (pari hors des
  // sites requis) qui y perd le moins de cote y est déplacée. null = impossible.
  const withRequired = (assign: string[]): string[] | null => {
    let a = assign;
    for (const rs of extraRequired) {
      if (a.includes(rs)) continue;
      let bestG = -1, bestRatio = 0;
      for (let g = 0; g < a.length; g++) {
        if (obligSites.includes(a[g]) || extraRequired.includes(a[g])) continue;
        const o = legGroupOdds(data, betsLegsArray[g], rs);
        const cur = legGroupOdds(data, betsLegsArray[g], a[g]);
        if (!o || !cur) continue;
        if (o / cur > bestRatio) { bestRatio = o / cur; bestG = g; }
      }
      if (bestG < 0) return null;
      a = a.slice();
      a[bestG] = rs;
    }
    return a;
  };

  // Freebet, plusieurs sites en priorité 1 : un seul calcul (programme linéaire) par ensemble
  // de couverture, qui choisit lui-même les sites ; forcément multi-sites.
  if (opts.betType === 'fb' && obligSites.length >= 2) {
    if (!opts.allowMulti) return results;
    const r = makeMultiP1Result(data, betsLegsArray, eventKeys, symmetry, opts, obligSites);
    return r ? [r] : results;
  }

  // Mission ou remboursé (v7.22.0) : en Cash avec l'objectif Gagner ou Perdre, un pari qui
  // remplirait la mission est toujours principal, donc soumis au montant de la mission. Sur un
  // site obligatoire où tout le remplit (ex. Betclic, cote min. 2, nuls à 22 et 31,9), aucune
  // couverture : perte égale partout, et la mise min. par pari tombe sur la plus forte cote, qui
  // fixe l'échelle de tout le reste (-31,77 € pour 191 € misés au lieu de -3,57 € pour 20 €).
  // Variantes : les paris des sites obligatoires dont la cote affichée atteint un seuil passent
  // en couverture (remboursent la mise totale en Gagner). Chaque cote présente est essayée comme
  // seuil, la plus petite exceptée (il reste un principal) ; la meilleure variante est gardée.
  // Avec une mise min., c'est l'optimum : les plus fortes cotes reçoivent les plus petites mises
  // (ce sont elles qui fixent l'échelle) et, pour un seuil donné, chaque pari moins coté laissé
  // principal réduit la perte. Calculé même si « Mission ou remboursé » est décoché : un pari
  // rétrogradé qui garde le montant de la mission la valide encore (résultat garanti).
  const demoteOn = opts.betType === 'cash' && (opts.cashObjective === 'gagner' || opts.cashObjective === 'perdre')
    && obligSites.length > 0;
  function bestDemoted(sitePerGroup: string[], allowSplit: boolean): CoveringSetResult | null {
    if (!demoteOn) return null;
    const odds = new Set<number>();
    betsLegsArray.forEach((legs, i) => {
      if (i === boostedIdx || !obligSites.includes(sitePerGroup[i])) return;
      const info = legGroupInfo(data, legs, sitePerGroup[i]);
      if (info && !info.isLay) odds.add(info.displayOdds);
    });
    let best: CoveringSetResult | null = null;
    for (const t of [...odds].sort((a, b) => b - a).slice(0, -1)) {
      const r = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroup, opts, boostedIdx, null, allowSplit, t);
      // Variante au-delà des issues max. par site (v7.24.0) : ne doit pas en masquer une autre.
      if (r && (!best || r.profit > best.profit) && !breaksIssueLimit(data, r, opts)) best = r;
    }
    return best;
  }

  // Helper: get best odds for a leg group from a list of sites
  function bestSiteForGroup(legRefs: LegRef[], sites: string[]): { site: string; odds: number } | null {
    let best: { site: string; odds: number } | null = null;
    for (const site of sites) {
      const o = legGroupOdds(data, legRefs, site);
      if (!o) continue;
      // Cote max : un site obligatoire trop coté laisse ce pari à un autre site (couverture)
      // au lieu de faire rejeter la combinaison.
      if ((opts.coteMax ?? 0) > 0 && (obligSites.length === 0 || obligSites.includes(site))) {
        const info = legGroupInfo(data, legRefs, site);
        if (!info || (!info.isLay && aboveCoteMax(info.displayOdds, opts))) continue;
      }
      if (!best || o > best.odds) best = { site, odds: o };
    }
    return best;
  }

  // --- UNI-SITE ---
  if (opts.allowUni) {
    // Determine which sites to try for uni
    let uniSites: string[];
    if (opts.betType === 'fb') {
      if (obligSites.length === 1) {
        uniSites = obligSites; // only the P1 site
      } else if (obligSites.length === 0) {
        uniSites = fbSites.length > 0 ? fbSites : allSites;
      } else {
        uniSites = []; // 2+ P1 sites: can't do uni
      }
    } else {
      uniSites = obligSites.length === 1 ? obligSites
        : obligSites.length === 0 ? allSites
        : []; // 2+ obligatory cash sites: can't do uni (would miss one)
    }
    // Sites requis en plus (mission obligatoire en Freebet) : uni-site seulement sur le site
    // requis lui-même, et rien s'il y en a deux ou plus (spécification).
    if (extraRequired.length) {
      const required = [...obligSites, ...extraRequired];
      uniSites = uniSites.filter(s => required.every(r => r === s));
    }

    for (const site of uniSites) {
      const sitePerGroup = betsLegsArray.map(() => site);
      if (hopelessAssign(sitePerGroup)) continue;
      const r = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroup, opts, boostedIdx);
      if (r) results.push(r);
      const rd = bestDemoted(sitePerGroup, false);
      if (rd) results.push(rd);
      // Variante multi-sites : les paris principaux complétés sur un site mieux coté (Cash).
      if (opts.allowMulti && opts.betType === 'cash') {
        if (r) {
          const rs = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroup, opts, boostedIdx, null, true);
          if (rs && rs.bets.length > r.bets.length) results.push(rs);
        }
        if (rd) {
          const rds = bestDemoted(sitePerGroup, true);
          if (rds && rds.bets.length > rd.bets.length) results.push(rds);
        }
      }
    }
  }

  // --- MULTI-SITE ---
  if (opts.allowMulti) {
    // Use all sites: freebet cover bets can be placed as cash on any site (e.g. exchange).
    // The obligatory-site check below ensures P1 freebet sites are included.
    const sitesToUse = allSites;

    let sitePerGroup: string[] = [];
    let valid = true;
    for (const legRefs of betsLegsArray) {
      const best = bestSiteForGroup(legRefs, sitesToUse);
      if (!best) { valid = false; break; }
      sitePerGroup.push(best.site);
    }
    if (valid) {
      const a = withRequired(sitePerGroup);
      if (a) sitePerGroup = a; else valid = false;
    }

    if (valid) {
      const uniqueSites = new Set(sitePerGroup);
      // Must be truly multi-site
      if (uniqueSites.size >= 2) {
        // For obligatory sites: ensure each obligatory site has at least one bet
        let obligOk = true;
        for (const os of obligSites) {
          if (!sitePerGroup.includes(os)) { obligOk = false; break; }
        }
        if (obligOk && !hopelessAssign(sitePerGroup)) {
          const r = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, sitePerGroup, opts, boostedIdx, null, true);
          if (r) results.push(r);
          const rd = bestDemoted(sitePerGroup, true);
          if (rd) results.push(rd);
        }
      }
    }

    // Répartitions exhaustives : chaque pari sur le meilleur site non obligatoire ou sur un site
    // obligatoire, e.g. [B,B,P], [B,P,B], [P,B,B] en plus de [B,P,P]. Avec plusieurs sites
    // obligatoires, chacun est essayé sur chaque pari (v7.20.0) : avant, seul le mieux coté
    // l'était, d'où aucun résultat quand une mission ne peut se faire que sur une issue où un
    // autre site obligatoire est mieux coté (Betclic 3,06 / Unibet 3,02, mission Unibet à 3).
    // Garde-fous : rien si aucun site non obligatoire ne peut prendre un pari (exchange et
    // combinés), n ≤ 8, et au-delà de MAX_SITE_ASSIGNMENTS répartitions, le seul meilleur site
    // obligatoire par pari (2^n, comportement d'avant).
    if (obligSites.length >= 1) {
      const n = betsLegsArray.length;
      const nonObligSites = allSites.filter(s => !obligSites.includes(s));
      let obligChoices: string[][] = betsLegsArray.map(legRefs =>
        obligSites.map(os => bestSiteForGroup(legRefs, [os])?.site).filter((s): s is string => !!s)
      );
      const nAssign = obligChoices.reduce((p, c) => p * (c.length + 1), 1);
      if (nAssign > MAX_SITE_ASSIGNMENTS) {
        obligChoices = betsLegsArray.map(legRefs => {
          const best = bestSiteForGroup(legRefs, obligSites);
          return best ? [best.site] : [];
        });
      }
      const nonObligChoice: (string | null)[] = betsLegsArray.map(legRefs =>
        bestSiteForGroup(legRefs, nonObligSites.length > 0 ? nonObligSites : allSites)?.site ?? null
      );

      if (n <= 8 && nonObligChoice.some(c => c !== null)) {
        // Compteur en base mixte, chiffre i = choix du pari i (0 : site non obligatoire,
        // k : k-ième site obligatoire). Un seul site obligatoire : mêmes répartitions, dans le
        // même ordre, que le masque binaire d'avant.
        const radix = obligChoices.map(c => c.length + 1);
        const digits = new Array(n).fill(0);
        const next = () => {
          for (let i = 0; i < n; i++) {
            if (++digits[i] < radix[i]) return true;
            digits[i] = 0;
          }
          return false;
        };
        while (next()) {
          const assignment: string[] = [];
          let valid = true;
          for (let i = 0; i < n; i++) {
            const choice = digits[i] > 0 ? obligChoices[i][digits[i] - 1] : nonObligChoice[i];
            if (!choice) { valid = false; break; }
            assignment.push(choice);
          }
          if (!valid) continue;
          if (new Set(assignment).size < 2) continue;
          if (obligSites.some(os => !assignment.includes(os))) continue;
          const withReq = withRequired(assignment);
          if (!withReq || hopelessAssign(withReq)) continue;
          const r = makeSimultResult(data, betsLegsArray, eventKeys, symmetry, withReq, opts, boostedIdx, null, true);
          if (r) results.push(r);
          const rd = bestDemoted(withReq, true);
          if (rd) results.push(rd);
        }
      }
    }
  }

  return results;
}

// Call trySimult once (no boost) OR, if boost active, iterate boost candidates
// (eligible groups = ceux qui peuvent être placés sur boostSite). Quand boostPct > 0
// on ne retourne QUE des résultats boostés (variantes sans boost ignorées).
function trySimultWithBoost(
  data: any,
  betsLegsArray: LegRef[][],
  eventKeys: string[],
  symmetry: 'sym' | 'asym' | 'asym-light',
  opts: EngineOpts,
  pruner?: SimultPruner,
): CoveringSetResult[] {
  const boostActive = (opts.boostPct ?? 0) > 0 && !!opts.boostSite;
  if (!boostActive) return trySimult(data, betsLegsArray, eventKeys, symmetry, opts, null, pruner);

  const results: CoveringSetResult[] = [];
  for (let i = 0; i < betsLegsArray.length; i++) {
    // Groupe éligible : au moins une cote dispo sur boostSite (sinon makeSimultResult rejette).
    if (legGroupOdds(data, betsLegsArray[i], opts.boostSite!) == null) continue;
    results.push(...trySimult(data, betsLegsArray, eventKeys, symmetry, opts, i, pruner));
  }
  return results;
}

// ===== SIMULT MAIN LOOP =====

// Combinaisons de matchs parcourues par computeSimult (tous shards confondus).
function countSimultCombos(data: any, opts: EngineOpts, topEvents: string[]): number {
  const nEvents = Object.keys(data).length;
  return opts.allowedNLegs.reduce((s, n) => s + C(n === 1 ? nEvents : topEvents.length, n), 0);
}

// Résultats gardés par combinaison de matchs et par catégorie (Mission garantie / ou remboursé),
// les meilleurs profits (v7.30.0). Sans plafond, deux matchs de rugby à ~100 covering sets chacun
// donnaient 10 000 croisements × répartitions de sites = 280 000 résultats par paire (médiane
// −18 €), 15 paires saturaient la mémoire. Au moins RESULTS_LIMIT de Cotorico (200) : le top
// global d'une catégorie ne compte jamais plus de MAX_RESULTS_PER_COMBO résultats d'une même
// combinaison, il est donc inchangé.
export const MAX_RESULTS_PER_COMBO = 200;

// Meilleur résultat par clé, limité aux `cap` meilleures clés. Taillé à cap + 25 % : un résultat
// sous le plancher (profit du cap-ième au dernier taillage) ne peut plus y entrer.
function makeTopResults(cap: number) {
  const best = new Map<string, CoveringSetResult>();
  let floor = -Infinity;
  const sorted = () => [...best.entries()].sort((a, b) => b[1].profit - a[1].profit);
  return {
    offer(key: string, r: CoveringSetResult) {
      if (r.profit <= floor) return;
      const prev = best.get(key);
      if (prev && prev.profit >= r.profit) return;
      best.set(key, r);
      if (best.size >= cap + Math.ceil(cap / 4)) {
        const kept = sorted().slice(0, cap);
        best.clear();
        for (const [k, v] of kept) best.set(k, v);
        floor = kept[cap - 1][1].profit;
      }
    },
    values(): CoveringSetResult[] { return sorted().slice(0, cap).map(([, v]) => v); },
    floor: () => floor,
  };
}

// Borne haute du profit de tout résultat simultané d'un ensemble de paris (v7.31.0), toutes
// répartitions de sites, compléments et variantes « ou remboursé » comprises, pour écarter un
// croisement sans le calculer. Cash sans boost seulement (sinon +∞, pas de borne).
// Le profit d'un résultat Cash est le résultat net de son issue la moins bonne (Miser : le même
// partout ; Gagner / Perdre : les issues fixes à 0 €, les autres en perte). Avec B_k la meilleure
// cote effective du pari k tous sites confondus et inv = Σ 1/B_k > 1 (pas d'arbitrage), une
// mission obligatoire « mise min. » remplie par le pari j (mise ≥ montant, cote ≥ cote min.) fixe
// son retour à au moins L = montant × cote de j sur le site : profit ≤ L × (1 − inv), ou
// −L / B_j si les autres paris dépassent seuls 100 % (a < 0). Le pari j n'étant pas connu, le
// meilleur des paris possibles ; toutes les missions devant être remplies, la plus basse des
// bornes. Une mission qu'aucun pari ne peut remplir : −∞ (aucun résultat possible, alors que le
// calcul complet ne s'en apercevait qu'après les mises de chaque répartition).
// Mission garantie (`guaranteed`) : chaque issue doit gagner avec un pari qui remplit chaque
// mission « Gagner » (isMissionGuaranteed), donc retour_k ≥ L_k pour tous les paris k ; profit ≤
// max sur m de m − Σ max(m, L_k) / B_k (m = retour de la moins bonne issue, maximum atteint en
// m = 0 ou en un L_k). Un pari sans site de mission possible : −∞ (catégorie impossible).
// Pour une répartition donnée (`assign`, dans trySimult) : B_k = cote du pari k sur son site, ou
// celle de son complément possible (meilleur site sans mission, `complementOdds`) si elle est
// meilleure et que le pari est sur un site à mission ; seuls les paris placés sur le site d'une
// mission peuvent la remplir.
interface ProfitBound { any: number; guaranteed: number }

// Pari sûrement principal (groupSatisfiesOblig de makeSimultResult) : il remplit les critères
// d'une mission obligatoire de son site. Une mission avec cote min. par sélection sur un combiné
// n'est pas vérifiée ici : le pari n'est alors pas compté (borne plus large, toujours juste).
function surelyPrincipal(legs: LegRef[], info: LegGroupInfo, missions: Mission[]): boolean {
  for (const m of missions) {
    if (m.importance !== 'obligatoire') continue;
    if ((m.nbCombinesMin || 1) > legs.length) continue;
    if (m.parisPerso && !legs.every(lg => isPersoMarket(lg.marketName))) continue;
    if (m.coteMin > 0 && info.displayOdds < m.coteMin) continue;
    if (m.coteMinParSelection > 0 && legs.length > 1) continue;
    return true;
  }
  return false;
}
// Fourni par computeSimult à trySimult : `skip` compare une borne aux planchers, `hasFloor` dit
// s'il y en a (sinon seule la faisabilité compte).
interface SimultPruner { skip(b: ProfitBound): boolean; hasFloor(): boolean }
const NO_BOUND: ProfitBound = { any: Infinity, guaranteed: Infinity };
const IMPOSSIBLE: ProfitBound = { any: -Infinity, guaranteed: -Infinity };
interface BoundAssignment {
  sites: string[]; obligSites: string[];
  complementOdds: (k: number) => number; // meilleure cote d'un site sans mission (en cache)
  info: (k: number, site: string) => LegGroupInfo | null; // legGroupInfo en cache
}

// `feasibilityOnly` : sans plancher à comparer, seulement −∞ (répartition impossible) ou +∞.
function simultProfitBound(data: any, betsLegsArray: LegRef[][], opts: EngineOpts, assign?: BoundAssignment, feasibilityOnly = false): ProfitBound {
  if ((opts.boostPct ?? 0) > 0 && opts.boostSite) return NO_BOUND;
  if (opts.betType === 'fb') return freebetProfitBound(data, betsLegsArray, opts, assign, feasibilityOnly);
  if (opts.betType !== 'cash') return NO_BOUND;
  const n = betsLegsArray.length;
  const sites = Object.keys(opts.sites);
  const B: number[] = [];
  let inv = 0;
  for (let k = 0; k < n; k++) {
    const legs = betsLegsArray[k];
    if (feasibilityOnly) {
      if (assign && !assign.info(k, assign.sites[k])) return IMPOSSIBLE;
      continue;
    }
    let best = 0;
    if (assign) {
      const info = assign.info(k, assign.sites[k]);
      if (!info) return IMPOSSIBLE;
      best = info.effOdds;
      if (!info.isLay && assign.obligSites.includes(assign.sites[k])) best = Math.max(best, assign.complementOdds(k));
    } else {
      for (const s of sites) {
        const o = legGroupOdds(data, legs, s);
        if (o && o > best) best = o;
      }
    }
    if (!best) return IMPOSSIBLE; // pari qu'aucun site ne prend
    B.push(best);
    inv += 1 / best;
  }
  if (inv <= 1 && !feasibilityOnly) return NO_BOUND;
  let any = Infinity, guaranteed = Infinity;
  // Mission « Gagner » garantie avec un autre site à mission obligatoire : impossible. Chaque issue
  // devrait être jouée sur le site de la mission, or l'autre site doit aussi recevoir un pari et
  // chaque pari n'a qu'un site obligatoire (les compléments vont sur des sites sans mission).
  const missionSites = Object.entries(opts.sites).filter(([, cfg]) => cfg.missions.some(m => m.importance === 'obligatoire'));
  if (missionSites.length >= 2 && missionSites.some(([, cfg]) => cfg.missions.some(m => m.importance === 'obligatoire' && m.objectif === 'gagner'))) {
    guaranteed = -Infinity;
  }
  for (const [site, cfg] of Object.entries(opts.sites)) {
    for (const m of cfg.missions) {
      if (m.importance !== 'obligatoire') continue;
      // Critères de betMeetsMission hors mise (la cote min. par sélection est ignorée : borne
      // plus large, toujours juste). L[j] = retour minimum du pari j s'il remplit la mission,
      // −1 s'il ne le peut pas.
      const L: number[] = new Array(n).fill(-1);
      for (let j = 0; j < n; j++) {
        const legs = betsLegsArray[j];
        if (assign && assign.sites[j] !== site) continue;
        if (legs.length < (m.nbCombinesMin || 1)) continue;
        if (m.parisPerso && !legs.every(l => isPersoMarket(l.marketName))) continue;
        const info = assign ? assign.info(j, site) : legGroupInfo(data, legs, site);
        if (!info || info.isLay) continue;
        if (m.coteMin > 0 && info.displayOdds < m.coteMin) continue;
        L[j] = m.montantMode === 'mise_min' ? Math.max(0, m.montant - AMOUNT_EPS) * info.effOdds : 0;
      }
      if (feasibilityOnly) {
        if (!L.some(l => l >= 0)) return IMPOSSIBLE;
        continue;
      }
      let bm = -Infinity;
      for (let j = 0; j < n; j++) {
        if (L[j] < 0) continue;
        const a = 1 - (inv - 1 / B[j]);
        const g = a >= 0 ? L[j] * (1 - inv) : -L[j] / B[j];
        if (g > bm) bm = g;
      }
      if (bm < any) any = bm;
      if (m.objectif === 'gagner') {
        let bg = -Infinity;
        if (L.every(l => l >= 0)) {
          for (const mm of [0, ...L]) {
            let v = mm;
            for (let k = 0; k < n; k++) v -= Math.max(mm, L[k]) / B[k];
            if (v > bg) bg = v;
          }
        }
        if (bg < guaranteed) guaranteed = bg;
      }
    }
  }
  // Répartition connue, Miser (v7.33.0) : les contraintes de montant (mise min. par pari, profit
  // net / brut min.) portent sur **chaque** pari principal de leur site (scaleFor), pas seulement
  // sur celui qui remplit la mission : retour_k ≥ L_k pour chacun. Ex. un outsider à 35,8 principal
  // sur Betclic avec 5 € minimum : retour ≥ 179 € sur cette issue. Pas en Gagner / Perdre : un
  // principal peut y être rétrogradé en couverture (bestDemoted), sans montant minimum.
  if (assign && !feasibilityOnly && opts.cashObjective !== 'gagner' && opts.cashObjective !== 'perdre') {
    const cons = amountConstraints(opts).filter(c => c.mode !== 'mise_totale');
    if (cons.length) {
      const Lp: number[] = new Array(n).fill(0);
      let anyL = false;
      for (let k = 0; k < n; k++) {
        const s = assign.sites[k];
        if (!assign.obligSites.includes(s)) continue;
        const info = assign.info(k, s);
        if (!info || info.isLay || !surelyPrincipal(betsLegsArray[k], info, opts.sites[s]?.missions ?? [])) continue;
        for (const c of cons) {
          if (c.site && c.site !== s) continue;
          const ret = c.mode === 'mise_min_par_pari' ? c.amount * info.effOdds
            : c.mode === 'profit_net_min' ? c.amount * info.effOdds / (info.effOdds - 1)
            : c.amount; // profit_brut : retour de l'issue
          if (ret > Lp[k]) { Lp[k] = ret; anyL = true; }
        }
      }
      if (anyL) {
        const amountEps = 1 - 1e-9; // arrondis (AMOUNT_EPS)
        let bp = -Infinity;
        for (const mm of [0, ...Lp]) {
          let v = mm;
          for (let k = 0; k < n; k++) v -= Math.max(mm, Lp[k] * amountEps) / B[k];
          if (v > bp) bp = v;
        }
        if (bp < any) any = bp;
      }
    }
  }
  return { any, guaranteed: Math.min(any, guaranteed) };
}

// ===== BORNE DE PROFIT EN FREEBET (v7.32.0) =====
// Tout résultat Freebet a le même résultat net P sur chaque issue (retour T) : freebet f_k à la
// cote o_k (gain net f_k × (o_k − 1)) ou cash c_k à la cote e_k, P = T − Σ c. Rapporté au freebet
// utilisé F = Σ f, P / F = (1 − Σ_cash 1/e) / Σ_fb 1/(o − 1) : au plus r_max, le même rapport avec
// les meilleures cotes, chaque issue en freebet ou en cash (programme fractionnaire : optimum à un
// sommet ; issues triées par a/b, a = meilleure cote fb − 1, b = meilleure cote cash, les
// premières en freebet). Vrai aussi pour la priorité 2 (P / (F1 + F2) = taux global), le pari
// d'un site en priorité 1 joué en cash pour une mission, et plusieurs sites en priorité 1
// (programme linéaire, chaque freebet joué en entier). Profit ≤ r_max × F_max (F_min si r_max
// < 0) ; F = freebets en priorité 1 (« Mise fb totale », le cas de Cotorico), relevé par la mise
// min. par pari (montant × max(o − 1) × Σ 1/(o − 1)) ou le profit min. (montant × Σ 1/(o − 1)),
// + freebets en priorité 2 (plafonnés au montant du site). Pas de borne si des mises minimales
// par site peuvent tout relever (facteur inconnu).
interface FbBoundCtx { p1: string[]; fbSites: string[]; p2: string[]; totalFB: number; p2Total: number; usable: boolean }
const fbBoundCtxCache = new WeakMap<EngineOpts, FbBoundCtx>();

function fbBoundCtx(opts: EngineOpts): FbBoundCtx {
  let c = fbBoundCtxCache.get(opts);
  if (c) return c;
  const p1 = getObligatorySites(opts);
  const p2 = p1.length && opts.allowMulti
    ? Object.entries(opts.sites).filter(([s, cfg]) => cfg.freebetPriority === 2 && cfg.freebetAmount > 0 && !p1.includes(s)).map(([s]) => s)
    : [];
  let totalFB = p1.reduce((s, site) => s + (opts.sites[site]?.freebetAmount ?? 0), 0);
  if (totalFB <= 0) totalFB = opts.amount;
  c = {
    p1, p2, totalFB,
    // Sans site en priorité 1, tous les paris (hors Lay) sont des freebets, sur n'importe quel site.
    fbSites: p1.length ? [...p1, ...p2] : Object.keys(opts.sites),
    p2Total: p2.reduce((s, site) => s + opts.sites[site].freebetAmount, 0),
    usable: !(opts.minStakes && Object.values(opts.minStakes).some(v => v > 0) && stakesScalable(opts)),
  };
  fbBoundCtxCache.set(opts, c);
  return c;
}

// Plus grand (1 − Σ_{k∉S} 1/b_k) / Σ_{k∈S} 1/a_k, S non vide ; a_k ≤ 0 : pari forcément en cash,
// b_k ≤ 0 : forcément en freebet. −∞ si aucune répartition possible.
function bestFbRate(a: number[], b: number[]): number {
  let num = 1, den = 0;
  const optional: number[] = [];
  for (let k = 0; k < a.length; k++) {
    if (a[k] <= 0 && b[k] <= 0) return -Infinity;
    if (a[k] <= 0) num -= 1 / b[k];
    else if (b[k] <= 0) den += 1 / a[k];
    else { num -= 1 / b[k]; optional.push(k); }
  }
  optional.sort((x, y) => a[y] / b[y] - a[x] / b[x]);
  let best = den > 0 ? num / den : -Infinity;
  for (const k of optional) {
    num += 1 / b[k];
    den += 1 / a[k];
    if (num / den > best) best = num / den;
  }
  return best;
}

function freebetProfitBound(data: any, betsLegsArray: LegRef[][], opts: EngineOpts, assign?: BoundAssignment, feasibilityOnly = false): ProfitBound {
  const ctx = fbBoundCtx(opts);
  if (!ctx.usable) return NO_BOUND;
  const n = betsLegsArray.length;
  const info = (k: number, s: string) => assign ? assign.info(k, s) : legGroupInfo(data, betsLegsArray[k], s);
  if (feasibilityOnly) {
    if (assign) for (let k = 0; k < n; k++) if (!info(k, assign.sites[k])) return IMPOSSIBLE;
    return NO_BOUND;
  }
  const allSites = Object.keys(opts.sites);
  const a: number[] = [], b: number[] = [];
  // Cotes fb − 1 des sites en priorité 1 (pour la mise min. par pari)
  let maxA1 = 0, sumInvA1 = 0;
  for (let k = 0; k < n; k++) {
    let ak = 0, bk = 0;
    const fbCapable = (s: string) => ctx.fbSites.includes(s);
    if (assign) {
      // Son site : freebet s'il le permet, ou cash (pari de priorité 1 joué en cash) ; ailleurs, une
      // couverture peut passer en freebet sur un site en priorité 2.
      const s = assign.sites[k];
      const i = info(k, s);
      if (!i) return IMPOSSIBLE;
      bk = i.effOdds;
      if (!i.isLay && (ctx.p1.length === 0 || ctx.p1.includes(s))) ak = i.effOdds - 1;
      else if (!i.isLay) for (const p of ctx.p2) {
        const j = info(k, p);
        if (j && !j.isLay && j.effOdds - 1 > ak) ak = j.effOdds - 1;
      }
    } else {
      for (const s of allSites) {
        const i = info(k, s);
        if (!i) continue;
        if (i.effOdds > bk) bk = i.effOdds;
        if (!i.isLay && fbCapable(s) && i.effOdds - 1 > ak) ak = i.effOdds - 1;
      }
    }
    a.push(ak);
    b.push(bk);
    // Mise min. / profit min. : cotes fb des sites en priorité 1 (tous les sites sans priorité 1)
    if (ak > 0) {
      const p1Sites = ctx.p1.length ? ctx.p1 : allSites;
      let lo = Infinity;
      for (const s of p1Sites) {
        const i = info(k, s);
        if (!i || i.isLay || i.effOdds <= 1) continue;
        if (i.effOdds - 1 > maxA1) maxA1 = i.effOdds - 1;
        if (i.effOdds - 1 < lo) lo = i.effOdds - 1;
      }
      if (lo < Infinity) sumInvA1 += 1 / lo;
    }
  }
  const r = bestFbRate(a, b);
  if (r === -Infinity) return IMPOSSIBLE;
  let fMax = ctx.totalFB;
  if (ctx.p1.length < 2) {
    if (opts.amountMode === 'mise_min_par_pari') fMax = Math.max(fMax, opts.amount * maxA1 * sumInvA1);
    else if (opts.amountMode === 'profit_net_min' || opts.amountMode === 'profit_brut') fMax = Math.max(fMax, opts.amount * sumInvA1);
  }
  fMax += ctx.p2Total;
  const bound = r >= 0 ? r * fMax : r * ctx.totalFB;
  return { any: bound, guaranteed: bound };
}

// Somme des 1/(meilleure cote) des côtés d'un covering set : plus petite = plus prometteur.
function coverSetInv(data: any, cs: LegRef[][], sites: string[]): number {
  let inv = 0;
  for (const legs of cs) {
    let best = 0;
    for (const s of sites) {
      const o = legGroupOdds(data, legs, s);
      if (o && o > best) best = o;
    }
    inv += best ? 1 / best : Infinity;
  }
  return inv;
}

function computeSimult(data: any, opts: EngineOpts, topEvents: string[], progress: Progress, shard?: ComputeShard, limit?: number): CoveringSetResult[] {
  const allEventKeys = Object.keys(data);
  const allSites = Object.keys(opts.sites);

  const out: CoveringSetResult[] = [];
  let globalCounter = 0;
  // Par combinaison de matchs (vidé à chaque combinaison) : catégorie → meilleurs résultats.
  let perCategory = new Map<string, ReturnType<typeof makeTopResults>>();
  // Catégorie Mission garantie / ou remboursé séparée (v7.22.0, une liste chacune depuis v7.30.0) : le meilleur résultat de
  // chacune est gardé, sinon une variante « ou remboursé » moins perdante (cf. bestDemoted dans
  // trySimult) effacerait le résultat garanti de la même structure.
  // Un résultat « ou remboursé » au-delà des issues max. par site (v7.24.0) est écarté avant :
  // il ne doit pas prendre la place d'un autre de même clé.
  // Catégories possibles : sans mission obligatoire Gagner / Perdre en Cash, isMissionGuaranteed
  // rend toujours undefined (''). Une catégorie décochée est écartée par filterMissionCoverage :
  // inutile de la garder ici.
  const hasMissionCategories = opts.betType === 'cash' && Object.values(opts.sites).some(cfg =>
    cfg.missions.some(m => m.importance === 'obligatoire' && (m.objectif === 'gagner' || m.objectif === 'perdre')));
  const openCats = hasMissionCategories
    ? [...(opts.allowMissionGuaranteed !== false ? ['G'] : []), ...(opts.allowMissionConditional !== false ? ['C'] : [])]
    : [''];
  // `limit` (v7.36.0, API) : l'appelant ne garde que les `limit` meilleurs résultats, toutes
  // combinaisons de matchs confondues. Par catégorie, le `limit`-ième meilleur profit déjà trouvé
  // dans le calcul devient aussi un plancher : rien en dessous ne peut être renvoyé.
  const overall = new Map<string, ReturnType<typeof makeTopResults>>();
  const floorOf = (c: string) => Math.max(perCategory.get(c)?.floor() ?? -Infinity, overall.get(c)?.floor() ?? -Infinity);
  const offer = (key: string, r: CoveringSetResult) => {
    // Sous le plancher de toutes les catégories ouvertes : rejeté sans calculer sa catégorie.
    if (openCats.every(c => r.profit <= floorOf(c))) return;
    const g = isMissionGuaranteed(data, r, opts);
    if (breaksIssueLimit(data, r, opts, g)) return;
    const cat = g === undefined ? '' : g ? 'G' : 'C';
    if (!openCats.includes(cat)) return;
    let top = perCategory.get(cat);
    if (!top) { top = makeTopResults(MAX_RESULTS_PER_COMBO); perCategory.set(cat, top); }
    top.offer(key, r);
    if (limit) {
      let all = overall.get(cat);
      if (!all) { all = makeTopResults(limit); overall.set(cat, all); }
      all.offer(key, r);
    }
  };
  // Croisement inutile à calculer (v7.31.0) : sa borne de profit (simultProfitBound) n'atteint le
  // plancher d'aucune catégorie ouverte, ou il ne peut donner aucun résultat (−∞).
  // Mission garantie : sa propre borne (plus basse, souvent −∞). Aussi passé à trySimult pour
  // chaque répartition de sites.
  const belowFloors = (b: ProfitBound) => openCats.every(c => {
    const bound = c === 'G' ? b.guaranteed : b.any;
    return bound === -Infinity || bound + 1e-9 <= floorOf(c);
  });
  const hasFloor = () => openCats.some(c => floorOf(c) > -Infinity);
  // Sans plancher, rien à comparer : la faisabilité est vérifiée par répartition (trySimult).
  const hopeless = (betsLegsArray: LegRef[][]) => hasFloor() && belowFloors(simultProfitBound(data, betsLegsArray, opts));
  const pruner: SimultPruner = { skip: belowFloors, hasFloor };
  // Covering sets d'un match du plus prometteur au moins prometteur : les bons croisements
  // passent d'abord et relèvent vite le plancher (même ensemble de résultats, autre ordre).
  const invCache = new Map<LegRef[][], number>();
  const byPromise = (sets: LegRef[][][]) => {
    for (const cs of sets) if (!invCache.has(cs)) invCache.set(cs, coverSetInv(data, cs, allSites));
    return sets.slice().sort((a, b) => invCache.get(a)! - invCache.get(b)!);
  };

  for (const n of opts.allowedNLegs) {
    const nStr = n === 1 ? 'Simples' : `Combinés de ${n}`;
    const hasSym = opts.allowSym;
    const hasAsym = opts.allowAsym && n > 1;
    const symSuffix = (hasSym && !hasAsym) ? ' • Symétrique' : (!hasSym && hasAsym) ? ' • Asymétrique' : '';
    const detail = `${nStr} • Simultané${symSuffix}`;

    const eventPool = n === 1 ? allEventKeys : topEvents;

    forEachCombo(eventPool, n, combo => {
      const myIdx = globalCounter++;
      if (shard && myIdx % shard.count !== shard.index) return;
      progress.step(detail);
      const repeat = n === 1 ? 1 : combo.reduce((p, ek) => p * coverSetsEntry(data, ek, opts).repeat, 1);
      joinCache = repeat >= JOIN_MIN_REPEAT ? new Map() : null;
      const comboKey = combo.slice().sort().join('|');
      const coverSetsPerEvent = combo.map(ek => n === 1 ? getCoverSets(data, ek, opts) : getComboCoverSets(data, ek, opts));
      if (coverSetsPerEvent.some(s => !s.length)) return;

      // Symétrique (rien à construire s'il est décoché, D4).
      if (opts.allowSym) forEachCoverSetCombo(coverSetsPerEvent.map(byPromise), chosen => {
        const betsLegsArray = generateCoveringBets(chosen);
        if (hopeless(betsLegsArray)) return;
        const symResults = trySimultWithBoost(data, betsLegsArray, combo, 'sym', opts, pruner);
        if (!symResults.length) return;
        // Clé de la structure (marchés + issues), indépendamment du site : seulement s'il y a des
        // résultats (la plupart des covering sets n'en donnent aucun, D4).
        const coverKey = betsLegsArray
          .map(group => group.map(l => l.marketName + ':' + l.outcomeName).sort().join('+'))
          .sort().join('||');
        for (const r of symResults) {
          const sitesKey = r.bets.map(b => b.site).join('+');
          offer(comboKey + '|' + coverKey + '|sym|' + r.placement + '|' + sitesKey, r);
        }
      });

      // Asymétrique (spécification) : chaque issue du match ancre seule ou combinée avec son
      // propre ensemble de couverture des autres matchs (cf. getAsymStructures). Les 20 structures
      // les plus prometteuses (score rapide) sont calculées.
      if (opts.allowAsym && n > 1) {
        const structs = getAsymStructures(data, combo, opts).sort((x, y) => y.score - x.score).slice(0, MAX_ASYM);
        for (const st of structs) {
          if (hopeless(st.legs)) continue;
          const orderedKeys = [combo[st.anchorIdx], ...combo.filter((_, i) => i !== st.anchorIdx)];
          const asymCoverKey = st.legs
            .map(group => group.map(l => l.marketName + ':' + l.outcomeName).sort().join('+'))
            .sort().join('||');
          for (const r of trySimultWithBoost(data, st.legs, orderedKeys, 'asym', opts, pruner)) {
            const sitesKey = r.bets.map(b => b.site).join('+');
            offer(comboKey + '|asym|' + asymCoverKey + '|' + r.placement + '|' + sitesKey, r);
          }
        }
      }

      // Asym-light (only for multi-match): score every split cheaply, build and compute the top-M
      if (opts.allowAsymLight && n > 1) {
        const MAX_ASYMLIGHT = 20;
        for (const sc of scoreAsymLightSplits(data, combo, opts, MAX_ASYMLIGHT)) {
          const s = asymLightSplitOf(sc);
          const legs = buildAsymLightLegs(s);
          if (hopeless(legs)) continue;
          const anchorKey = combo[s.anchorIdx];
          const orderedKeys = [anchorKey, ...combo.filter((_, i) => i !== s.anchorIdx)];
          const alCoverKey = legs
            .map(group => group.map(l => l.marketName + ':' + l.outcomeName).sort().join('+'))
            .sort().join('||');
          const alResults = trySimultWithBoost(data, legs, orderedKeys, 'asym-light', opts, pruner);
          for (const r of alResults) {
            const sitesKey = r.bets.map(b => b.site).join('+');
            offer(comboKey + '|asym-light|' + s.anchorIdx + '|' + alCoverKey + '|' + r.placement + '|' + sitesKey, r);
          }
        }
      }

      // Pas de push(...liste) : cf. compute().
      for (const top of perCategory.values()) for (const r of top.values()) out.push(r);
      perCategory = new Map();
    });
  }
  joinCache = null;

  return out;
}

// ===== SEQUENTIAL COMPUTATION =====

// ===== SÉQUENTIEL : SÉLECTIONS =====

// Marché dont le résultat tombe à la mi-temps (1re mi-temps) : « 1X2 MT1 »…
const FIRST_HALF_MARKET = /\bMT1\b|\b1(?:re|ère|er)?\s*mi-?temps\b|\bfirst half\b|\b1st half\b/i;

const normSport = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Délai (ms) entre le coup d'envoi d'un match et le moment où le match suivant d'un combiné
// séquentiel peut commencer : résultat des marchés joués (durée du sport, 1re mi-temps si tous
// sont des marchés de 1re mi-temps) + marge. Sans seqTiming : MIN_GAP_MS.
function seqResultDelayMs(timing: SeqTiming | undefined, sport: string | undefined, marketNames: string[]): number {
  if (!timing) return MIN_GAP_MS;
  const key = normSport(sport ?? '');
  const d = (key && timing.sports.find(s => normSport(s.name) === key || s.aliases.some(a => normSport(a) === key))) || timing.default;
  const half = marketNames.length > 0 && marketNames.every(m => FIRST_HALF_MARKET.test(m));
  const minutes = (half && d.half != null ? d.half : d.full) + (timing.marginMinutes || 0);
  return minutes * 60 * 1000;
}

// Issue couverte d'une sélection séquentielle, sur son meilleur site.
interface SeqCoverSide {
  legRef: LegRef;          // betType Back ou Lay
  site: string;
  e: number;               // cote effective (retour / engagement) : Back cote nette ; Lay (lGross − c) / (lGross − 1)
  oddsGross: number;       // cote affichée (Lay : lGross)
  lGross: number | null;   // Lay
}

// Sélection d'un combiné séquentiel : une ou deux issues jouées (dans le combiné, sur le site du
// combiné) et les autres issues de la règle couvertes à part, chacune sur son meilleur site.
//  - deux issues jouées : plusieurs combinés, qui rapportent tous la même chose (spécification,
//    exemples 2 à 4 : M1 A • M2 A et M1 A • M2 B) ;
//  - plusieurs issues couvertes : couverture répartie (exemples 1 et 5 : M1 B et M1 C).
// Les issues jouées valent une cote équivalente b = 1 / Σ 1/b_p, les issues couvertes une cote
// effective équivalente E = 1 / Σ 1/e : les formules d'une sélection simple s'appliquent.
interface SeqLeg {
  eventKey: string;
  dateTime: number | null;
  principal: { marketName: string; outcomeName: string; b: number; bGross: number }[];
  b: number;
  cover: SeqCoverSide[];
  E: number;
  bestK: number;           // E / (E − 1) : coût de la couverture
  resultAfterMs: number;   // délai avant le match suivant (cf. seqResultDelayMs)
}

// Au plus 2 issues jouées par sélection (au-delà, trop de combinés).
const MAX_SEQ_PRINCIPAL_ISSUES = 2;

// Sélection à une issue jouée et une issue couverte (règles à 2 issues, findCoversForOutcome).
function seqLegFromLeg(l: Leg, data: any, opts: EngineOpts): SeqLeg {
  const c = l.bestCover;
  const lay = c.type === 'lay';
  const e = lay ? (c.lGross! - c.c!) / (c.lGross! - 1) : c.odds;
  return {
    eventKey: l.eventKey,
    dateTime: l.dateTime,
    principal: [{ marketName: l.marketName, outcomeName: l.outcomeName, b: l.b, bGross: l.bGross }],
    b: l.b,
    cover: [{
      legRef: { eventKey: l.eventKey, marketName: c.marketName, outcomeName: c.outcomeName, betType: lay ? 'Lay' : 'Back' },
      site: c.site, e, oddsGross: c.oddsGross, lGross: lay ? c.lGross : null,
    }],
    E: e,
    bestK: c.k,
    resultAfterMs: seqResultDelayMs(opts.seqTiming, data[l.eventKey]?.sport, [l.marketName]),
  };
}

// Sélections tirées des règles à 3 issues ou plus (ensembles de couverture d'un match) : chaque
// partage des issues entre jouées (1 ou 2, Back cotées sur le site du combiné) et couvertes.
function multiIssueSeqLegs(data: any, eventKey: string, sets: LegRef[][][], site: string, placement: SeqPlacement, opts: EngineOpts): SeqLeg[] {
  const event = data[eventKey];
  const dateTime = event?.dateTime ? new Date(event.dateTime).getTime() : null;
  const priced = (lr: LegRef, s: string) => event?.markets?.[lr.marketName]?.[lr.outcomeName]?.[s];
  const sites = Object.keys(opts.sites);

  // Meilleur site pour couvrir une issue (mêmes règles que findCoversForOutcome : Uni-site /
  // Multi-sites, pas de Lay sur le site du combiné, cotes min. / max. sur ce site).
  const coverSide = (lr: LegRef): SeqCoverSide | null => {
    let best: SeqCoverSide | null = null;
    for (const s of sites) {
      if (!seqSiteAllowed(s, site, placement)) continue;
      const v = priced(lr, s);
      if (v == null) continue;
      let side: SeqCoverSide;
      if (lr.betType === 'Lay') {
        if (s === site) continue;
        const lay = getLayInfo(v);
        if (!lay || lay.lGross <= 1) continue;
        const e = (lay.lGross - lay.c) / (lay.lGross - 1);
        if (!(e > 1)) continue;
        side = { legRef: lr, site: s, e, oddsGross: lay.lGross, lGross: lay.lGross };
      } else {
        const o = getBackOdds(v);
        if (!o || o <= 1) continue;
        const og = getBackOddsGross(v) ?? o;
        if (s === site && ((opts.coteMin > 0 && og < opts.coteMin) || aboveCoteMax(og, opts))) continue;
        side = { legRef: lr, site: s, e: o, oddsGross: og, lGross: null };
      }
      if (!best || side.e > best.e) best = side;
    }
    return best;
  };

  const out: SeqLeg[] = [];
  for (const set of sets) {
    const sides = set.map(g => g[0]);
    const m = sides.length;
    if (m < 3) continue;
    const covers = new Map<number, SeqCoverSide | null>();
    const cov = (j: number) => {
      if (!covers.has(j)) covers.set(j, coverSide(sides[j]));
      return covers.get(j)!;
    };
    for (let mask = 1; mask < (1 << m) - 1; mask++) {
      const pIdx = sides.map((_, j) => j).filter(j => (mask >> j) & 1);
      if (pIdx.length > MAX_SEQ_PRINCIPAL_ISSUES) continue;
      const principal: SeqLeg['principal'] = [];
      for (const j of pIdx) {
        const lr = sides[j];
        if (lr.betType !== 'Back') break;
        const v = priced(lr, site);
        if (isExchange(v)) break; // pas de combiné sur un exchange (C4)
        const b = getBackOdds(v);
        if (!b || b <= 1) break;
        principal.push({ marketName: lr.marketName, outcomeName: lr.outcomeName, b, bGross: getBackOddsGross(v) ?? b });
      }
      if (principal.length !== pIdx.length) continue;
      const cover: SeqCoverSide[] = [];
      for (let j = 0; j < m; j++) {
        if ((mask >> j) & 1) continue;
        const c = cov(j);
        if (!c) break;
        cover.push(c);
      }
      if (cover.length !== m - pIdx.length) continue;
      const invE = cover.reduce((s, c) => s + 1 / c.e, 0);
      if (!(invE < 1)) continue; // couverture plus chère que ce qu'elle rapporte
      // Issues jouées à cote équivalente ≤ 1 (ex. « 1 ou 2 » à 1,3 et 4) : rien à gagner, et des
      // couvertures négatives en « Perdre ».
      const b = 1 / principal.reduce((s, p) => s + 1 / p.b, 0);
      if (!(b > 1)) continue;
      const E = 1 / invE;
      out.push({
        eventKey, dateTime, principal, b, cover, E, bestK: E / (E - 1),
        resultAfterMs: seqResultDelayMs(opts.seqTiming, event?.sport, principal.map(p => p.marketName)),
      });
    }
  }
  return out;
}

// Sélections séquentielles d'un site : pour chaque ensemble d'issues jouées, la couverture la
// moins chère (règle à 2 issues ou couverture répartie).
function collectSeqLegs(data: any, site: string, placement: SeqPlacement, opts: EngineOpts, multiSets: Map<string, LegRef[][][]>): SeqLeg[] {
  const best = new Map<string, SeqLeg>();
  const add = (l: SeqLeg) => {
    const k = l.eventKey + '|' + l.principal.map(p => `${p.marketName}#${p.outcomeName}`).sort().join('+');
    const cur = best.get(k);
    if (!cur || l.bestK < cur.bestK) best.set(k, l);
  };
  for (const l of collectLegsForSite(data, site, placement, opts)) add(seqLegFromLeg(l, data, opts));
  for (const [ek, sets] of multiSets) for (const l of multiIssueSeqLegs(data, ek, sets, site, placement, opts)) add(l);
  return [...best.values()];
}

// Pari d'un résultat séquentiel ramené à une unité de mise totale des combinés (Cash) : sert aux
// contraintes de montant.
interface SeqUnit { site: string; principal: boolean; stake: number; committed: number; net: number; gross: number }

// Séquentiel Cash : mise totale des combinés exigée par les contraintes de montant (toutes tenues,
// la plus exigeante l'emporte). Une contrainte porte sur les paris du site du combiné (combinés et
// couvertures sur ce site), ou sur les couvertures d'un autre site si elle est limitée à ce site.
// NaN = impossible.
function seqUnitsScale(units: SeqUnit[], site: string, opts: EngineOpts): number {
  let S = 0;
  for (const c of amountConstraints(opts)) {
    const onPrincipalSite = !c.site || c.site === site;
    const us = units.filter(u => onPrincipalSite ? (u.principal || u.site === site) : (!u.principal && u.site === c.site));
    if (!us.length) continue;
    let sp: number;
    switch (c.mode) {
      case 'mise_totale':       sp = c.amount / us.reduce((s, u) => s + u.committed, 0); break;
      case 'mise_min_par_pari': sp = c.amount / Math.min(...us.map(u => u.stake)); break;
      // Site du combiné : retour brut des combinés. Autre site : au moins une de ses
      // couvertures doit atteindre le montant (comme le contrôle de la mission).
      case 'profit_brut':       sp = c.amount / Math.max(...(onPrincipalSite ? us.filter(u => u.principal) : us).map(u => u.gross)); break;
      case 'profit_net_min': {
        // Gain net de chaque pari concerné quand il gagne.
        const minNet = Math.min(...us.map(u => u.net));
        sp = minNet > 1e-9 ? c.amount / minNet : NaN;
        break;
      }
      default: sp = c.amount;
    }
    if (!isFinite(sp) || sp <= 0) return NaN;
    S = Math.max(S, sp);
  }
  return S > 0 ? S : NaN;
}

// Sélections candidates aux combinés séquentiels d'un site (les TOP_SEQ meilleures).
function seqPool(legs: SeqLeg[], opts: EngineOpts): SeqLeg[] {
  return legs
    .filter(l => l.dateTime !== null)
    // Filter coteMinParSelection BEFORE slicing to TOP_SEQ. Otherwise the top-50
    // is ranked by b/bestK (coverage efficiency), which often favors moderate-odds
    // legs over high-odds ones — leaving few or no combos where all legs satisfy
    // the per-selection minimum.
    .filter(l => opts.coteMinParSelection <= 0 || l.principal.every(p => p.bGross >= opts.coteMinParSelection))
    // Cote max : une issue au-dessus donnerait un combiné au-dessus (cotes > 1).
    .filter(l => !l.principal.some(p => aboveCoteMax(p.bGross, opts)))
    .sort((a, b) => (opts.betType === 'fb'
      ? (b.b - 1) / b.bestK - (a.b - 1) / a.bestK
      : b.b / b.bestK - a.b / a.bestK
    ))
    .slice(0, TOP_SEQ);
}

// Combinés séquentiels de n sélections : matchs distincts, chacun commençant une fois le résultat
// du précédent connu (resultAfterMs après son coup d'envoi). Même ordre de parcours que les
// anciennes boucles i/j/m.
function forEachSeqChain<T extends { dateTime: number | null; eventKey: string; resultAfterMs: number }>(pool: T[], n: number, fn: (legs: T[]) => void) {
  const chain: T[] = [];
  const rec = () => {
    if (chain.length === n) { fn(chain.slice()); return; }
    const prev = chain[chain.length - 1];
    for (const l of pool) {
      if (prev) {
        if (!l.dateTime || !prev.dateTime || l.dateTime <= prev.dateTime) continue;
        if (l.dateTime - prev.dateTime < prev.resultAfterMs) continue;
        if (chain.some(c => c === l || c.eventKey === l.eventKey)) continue;
      }
      chain.push(l); rec(); chain.pop();
    }
  };
  rec();
}

interface SeqPrep {
  nList: number[];
  // Une liste de sélections par site du combiné et par placement coché (uni, multi).
  pools: { site: string; placement: SeqPlacement; pool: SeqLeg[] }[];
  total: number; // combinés parcourus, tous shards confondus
}

function prepareSeq(data: any, opts: EngineOpts): SeqPrep | null {
  const obligSites = getObligatorySites(opts);
  const sitesToUse = obligSites.length > 0 ? obligSites
    : opts.betType === 'fb' ? getFreebetEligibleSites(opts)
    : Object.keys(opts.sites);

  if (!sitesToUse.length || (!opts.allowUni && !opts.allowMulti)) return null;

  // Ensembles de couverture à 3 issues ou plus de chaque match daté (couvertures réparties,
  // plusieurs issues jouées) : calculés une fois pour tous les sites.
  const multiSets = new Map<string, LegRef[][][]>();
  for (const [ek, ev] of Object.entries(data) as [string, any][]) {
    if (!ev?.dateTime) continue;
    const sets = getCoverSets(data, ek, opts).filter(s => s.length >= 3);
    if (sets.length) multiSets.set(ek, sets);
  }

  const placements: SeqPlacement[] = [...(opts.allowUni ? ['uni' as const] : []), ...(opts.allowMulti ? ['multi' as const] : [])];
  const pools: SeqPrep['pools'] = [];
  for (const site of sitesToUse)
    for (const placement of placements)
      pools.push({ site, placement, pool: seqPool(collectSeqLegs(data, site, placement, opts, multiSets), opts) });

  // Combinés de 2 à 5 sélections (un simple n'a rien de séquentiel : simultané).
  const nList = opts.allowedNLegs.filter(x => x >= 2 && x <= 5);
  let total = 0;
  for (const n of nList)
    for (const { pool } of pools) forEachSeqChain(pool, n, () => { total++; });
  return { nList, pools, total };
}

function computeSeq(data: any, opts: EngineOpts, prep: SeqPrep, progress: Progress, shard?: ComputeShard): CoveringSetResult[] {

  const results: CoveringSetResult[] = [];
  let seqCounter = 0;

  for (const n of prep.nList) {
    const detail = `Combinés de ${n} • Séquentiel`;

    for (const { site, pool } of prep.pools) {
      // Freebet : la mise des combinés est le freebet disponible du site (en mode simple,
      // c'est le montant saisi). opts.amount ne sert que de secours.
      const fbStake = (opts.sites[site]?.freebetAmount ?? 0) > 0 ? opts.sites[site].freebetAmount : opts.amount;

      const trySeqCombo = (legList: SeqLeg[]) => {
        if (opts.coteMinParSelection > 0 && legList.some(l => l.principal.some(p => p.bGross < opts.coteMinParSelection))) return;
        // Pas de matrice d'issues croisées en séquentiel (cf. doc « Symétrie ») : toujours 'sym'.
        // Le flag allowAsym ne s'applique qu'au simultané.
        const symmetry: 'sym' = 'sym';
        if (!opts.allowSym) return;

        // Combinés joués : une issue jouée par sélection (plusieurs combinés si une sélection en a
        // plusieurs). Cotes arrondies à 2 décimales (convention bookmaker : la cote du ticket).
        let sideCombos: SeqLeg['principal'][] = [[]];
        for (const leg of legList) sideCombos = sideCombos.flatMap(c => leg.principal.map(p => [...c, p]));
        const combos = sideCombos.map(ps => ({
          legs: ps.map((p, i) => ({ eventKey: legList[i].eventKey, marketName: p.marketName, outcomeName: p.outcomeName, betType: 'Back' as const })),
          B: roundCombo(ps.reduce((x, p) => x * p.b, 1)),
          BGross: roundCombo(ps.reduce((x, p) => x * p.bGross, 1)),
        }));
        // Cotes min. et max. sur la cote de chaque combiné (cote affichée), comme en simultané.
        for (const c of combos) {
          if (opts.coteMin > 0 && c.BGross < opts.coteMin) return;
          if (aboveCoteMax(c.BGross, opts)) return;
        }
        const K = legList.reduce((p, l) => p * l.bestK, 1);

        // Paris de couverture de la sélection i pour un engagement total `committed`, réparti
        // entre ses issues pour qu'elles rapportent toutes committed × E.
        const coverBets = (i: number, committed: number): BetDetail[] => {
          const leg = legList[i];
          return leg.cover.map(cs => {
            const part = committed * leg.E / cs.e;
            const lay = cs.legRef.betType === 'Lay';
            return {
              legs: [cs.legRef], site: cs.site, odds: cs.oddsGross,
              stake: lay ? part / (cs.lGross! - 1) : part,
              betType: 'cash' as const, role: 'cover' as const, seqStep: i + 1,
              ...(lay ? { liability: part } : {}),
            };
          });
        };
        const pushResult = (bets: BetDetail[], profit: number, rate: number, totalCash: number,
          noBoost?: { profitNoBoost: number; rateNoBoost: number }) => {
          if (bets.some(b => !(b.stake > 0))) return; // mise nulle ou négative : pas de résultat
          const { satisfiedMissions, obligatoryOk } = checkAllMissions(data, bets, opts);
          if (!obligatoryOk) return;
          const uniqueSites = new Set(bets.map(b => b.site));
          results.push({
            timing: 'seq', placement: uniqueSites.size === 1 ? 'uni' : 'multi', symmetry,
            bets, eventKeys: [...new Set(legList.map(l => l.eventKey))], nMatches: legList.length,
            profit, rate, totalCash, satisfiedMissions,
            ...(noBoost ?? {}),
          });
        };

        if (opts.betType === 'fb') {
          // Combinés en freebet : chacun rapporte X = mise × (cote − 1) s'il gagne. X vient du
          // freebet du site, relevé si le mode de montant l'exige (comme en simultané) : mise
          // min. = montant ; profit net / brut : X au moins égal au montant.
          const invFb = combos.reduce((s, c) => s + 1 / (c.B - 1), 0);
          let X = fbStake / invFb;
          if (opts.amountMode === 'mise_min_par_pari') X = Math.max(X, opts.amount * Math.max(...combos.map(c => c.B - 1)));
          else if (opts.amountMode === 'profit_net_min' || opts.amountMode === 'profit_brut') X = Math.max(X, opts.amount);
          if (!isFinite(X) || X <= 0) return;
          const fbBets = (X: number): BetDetail[] => {
            const profit = X / K;
            const bets: BetDetail[] = combos.map(c => ({
              legs: c.legs, site, odds: c.BGross, stake: X / (c.B - 1), betType: 'fb' as const, role: 'principal' as const, seqStep: 0,
            }));
            let kPrev = 1;
            for (let i = 0; i < legList.length; i++) {
              bets.push(...coverBets(i, profit * kPrev / (legList[i].E - 1)));
              kPrev *= legList[i].bestK;
            }
            return bets;
          };
          let bets = fbBets(X);
          // Mises minimales par site (v7.24.0) : toutes les mises sont proportionnelles à X.
          const fMin = minStakeFactor(bets, opts);
          if (fMin > 1) {
            if (!stakesScalable(opts)) return;
            X *= fMin;
            bets = fbBets(X);
          }
          const S = X * invFb;
          const profit = X / K;
          pushResult(bets, profit, profit / S, bets.filter(b => b.betType === 'cash').reduce((s, b) => s + (b.liability ?? b.stake), 0));
          return;
        }

        // Boost (Cash) : comme en simultané, seulement des résultats boostés, avec UNE issue boostée
        // sur le site du boost : ici le combiné, s'il est seul et placé sur ce site. Cote boostée
        // 1 + (B − 1) × (1 + boost %) ; couvertures dimensionnées sur cette cote.
        const boostActive = (opts.boostPct ?? 0) > 0 && !!opts.boostSite;
        if (boostActive && (site !== opts.boostSite || combos.length > 1)) return;

        // Cash, par unité de mise totale S des combinés. Déroulement réel : la couverture i n'est
        // placée que si les sélections précédentes ont gagné ; si elle gagne, le combiné est perdu et
        // les couvertures suivantes ne sont jamais placées (C1, C2, v7.12.0).
        //  - 'miser' : couvertures composées par leg.bestK, profit égal partout (T = S × B / K) ;
        //  - 'gagner' : une couverture gagnante rembourse tout ce qui a été misé jusque-là (combinés
        //    + couvertures précédentes) : résultat nul, C_i = (S + Σ_{j<i} C_j) / (E_i − 1). La perte
        //    est sur les combinés gagnants ;
        //  - 'perdre' : les combinés gagnants remboursent tout, la perte est sur une couverture gagnante.
        // f : facteur de boost (1 = sans boost).
        const cashResult = (f: number) => {
          const boost = (o: number) => f === 1 ? o : 1 + (o - 1) * f;
          const cB = combos.map(c => boost(c.B));                  // cotes nettes (boostée si f > 1)
          const cBGross = combos.map(c => boost(c.BGross));
          const invBf = cB.reduce((x, b) => x + 1 / b, 0);
          const Bf = 1 / invBf;
          const rate = Bf / K;
          const obj = opts.cashObjective;
          // Engagement de la couverture i (mise Back, engagement Lay), par unité de S. Perdre
          // compose les cotes des sélections : la dernière prend la cote qui ramène le produit à
          // celle des combinés, Π b = Bf (cote arrondie du ticket, boost compris). Gagner : kPrev1
          // = total engagé avant la couverture i (combinés + couvertures précédentes).
          const coverUnit: number[] = [];
          let kPrev1 = 1;
          legList.forEach((leg, i) => {
            const b = i === legList.length - 1 && obj === 'perdre' ? Bf / kPrev1 : leg.b;
            if (obj === 'miser') { coverUnit.push(rate * kPrev1 / (leg.E - 1)); kPrev1 *= leg.bestK; }
            else if (obj === 'gagner') { const c = kPrev1 / (leg.E - 1); coverUnit.push(c); kPrev1 += c; }
            else { coverUnit.push(kPrev1 * (b - 1)); kPrev1 *= b; }
          });
          const comboUnit = cB.map(b => (1 / b) / invBf);
          const units: SeqUnit[] = [
            ...combos.map((_, ci) => ({
              site, principal: true, stake: comboUnit[ci], committed: comboUnit[ci],
              net: comboUnit[ci] * (cB[ci] - 1), gross: comboUnit[ci] * cB[ci],
            })),
            ...legList.flatMap((leg, i) => leg.cover.map(cs => {
              const part = coverUnit[i] * leg.E / cs.e;
              const stake = cs.legRef.betType === 'Lay' ? part / (cs.lGross! - 1) : part;
              return { site: cs.site, principal: false, stake, committed: part, net: part * (cs.e - 1), gross: stake * cs.oddsGross };
            })),
          ];
          let S = seqUnitsScale(units, site, opts);
          if (!isFinite(S) || S <= 0) return null;
          // Mises minimales par site (v7.24.0) : S relevé pour que chaque pari (combinés et
          // couvertures, mises par unité de S) atteigne le minimum de son site.
          const fMin = minStakeFactor(units.map(u => ({ site: u.site, stake: u.stake * S })), opts);
          if (fMin > 1) {
            if (!stakesScalable(opts)) return null;
            S *= fMin;
          }

          const bets: BetDetail[] = combos.map((c, ci) => ({
            legs: c.legs, site, odds: cBGross[ci], stake: comboUnit[ci] * S, betType: 'cash' as const, role: 'principal' as const, seqStep: 0,
            ...(f > 1 ? { boosted: true, oddsBase: c.BGross } : {}),
          }));
          const coverCommitted: number[] = [];
          for (let i = 0; i < legList.length; i++) {
            coverCommitted.push(coverUnit[i] * S);
            bets.push(...coverBets(i, coverUnit[i] * S));
          }
          const coversTotal = coverCommitted.reduce((x, c) => x + c, 0);
          let profit: number;
          if (obj === 'miser') profit = S * rate - S;
          else if (obj === 'gagner') profit = S * (Bf - 1) - coversTotal; // perte si les combinés gagnent
          else {
            // Pire cas d'une couverture gagnante : son gain net moins les combinés et les
            // couvertures PRÉCÉDENTES perdus (les suivantes ne sont jamais placées).
            let worst = Infinity;
            let before = 0;
            for (let i = 0; i < legList.length; i++) {
              const net = coverCommitted[i] * (legList[i].E - 1) - S - before;
              if (net < worst) worst = net;
              before += coverCommitted[i];
            }
            profit = isFinite(worst) ? worst : 0;
          }
          return { bets, profit, rate, totalCash: S + coversTotal };
        };

        const main = cashResult(boostActive ? 1 + opts.boostPct! / 100 : 1);
        if (!main) return;
        // Boost : profit et taux du même résultat sans boost, pour comparer (comme en simultané).
        const ref = boostActive ? cashResult(1) : null;
        pushResult(main.bets, main.profit, main.rate, main.totalCash,
          ref ? { profitNoBoost: ref.profit, rateNoBoost: ref.rate } : undefined);
      };

      forEachSeqChain(pool, n, legList => {
        const idx = seqCounter++;
        if (shard && idx % shard.count !== shard.index) return;
        progress.step(detail);
        trySeqCombo(legList);
      });
    }
  }

  return results;
}

// ===== MAIN EXPORT =====

export interface ComputeShard { index: number; count: number }

export function compute(
  data: any,
  opts: EngineOpts,
  onProgress?: (detail: string, done: number, total: number) => void,
  shard?: ComputeShard,
  // Nombre de résultats que l'appelant gardera (API). Le simultané n'en rend alors pas forcément
  // davantage ; sans limite (interface), jusqu'à MAX_RESULTS_PER_COMBO par combinaison de matchs.
  limit?: number,
): AllResults {
  // Totaux connus d'avance : une seule barre de progression (simultané puis séquentiel).
  const topEvents = opts.allowSimult ? getTopEvents(data, opts) : [];
  const seqPrep = opts.allowSeq ? prepareSeq(data, opts) : null;
  const total = shardShare(opts.allowSimult ? countSimultCombos(data, opts, topEvents) : 0, shard)
    + shardShare(seqPrep?.total ?? 0, shard);
  const progress = makeProgress(total, onProgress);

  // Pas de push(...liste) : au-delà d'environ 100 000 résultats, l'étalement dépasse la pile.
  const simult = opts.allowSimult ? computeSimult(data, opts, topEvents, progress, shard, limit) : [];
  const seq = seqPrep ? computeSeq(data, opts, seqPrep, progress, shard) : [];
  progress.flush();

  return filterMissionCoverage(data, simult.concat(seq), opts).sort((a, b) => b.profit - a.profit);
}
