// Libellés d'issues et liens pré-remplis vers calc-couverture / couv-seq.
// Partagé par l'interface (app.ts) et l'API (api/server.mjs) : aucune dépendance au DOM.
import LZString from 'lz-string';
import { eventDisplayName, getBackOddsGross } from './engine';
import type { AmountConstraint, AmountMode, BetDetail, CashObjective, CoveringSetResult, LegRef } from './types';

export interface LinkContext {
  data: any;              // cotes, format Betxtractor (noms d'équipes, dates, cotes par site)
  sitesInfo: any | null;  // assets/sites-informations.json (commissions)
  // Montant(s) du calcul : décident de l'issue fixée dans calc-couverture. Ceux passés au moteur
  // (en mode avancé, tirés des missions), pas les réglages du mode simple.
  amountMode: AmountMode;
  amount?: number;
  amountConstraints?: AmountConstraint[];
  cashObjective?: CashObjective; // Gagner : issues de couverture non distribuées (remboursent la mise totale)
  baseUrl: string;        // racine des utilitaires : '../' depuis l'interface, 'https://utils.calleau.org/' sinon
}

// Libellé texte d'une issue ("1" → nom de l'équipe, "1/X", écart de buts…).
export function issueLabelText(data: any, outcomeName: string, eventKey: string): string {
  const opp = data?.[eventKey]?.opponents;
  // Tournoi (golf) : l'issue est déjà le nom du participant ; ses opposants ne sont pas « équipe 1 / 2 »
  if (!opp || data?.[eventKey]?.type === 'competition') return outcomeName;
  const k = outcomeName.trim();
  const side = (s: string) => s === '1' ? String(opp['1'] ?? s) : s === '2' ? String(opp['2'] ?? s) : 'Nul';
  if (k === '1' || k === '2' || k === 'X') return side(k);
  // Mi-temps / fin de match ("1/X") : résultat à la mi-temps / en fin de match
  const htft = k.match(/^([12X])\/([12X])$/);
  if (htft) return `${side(htft[1])} / ${side(htft[2])}`;
  const eh = goalDiffLabel(k, String(opp['1'] ?? '1'), String(opp['2'] ?? '2'));
  if (eh) return eh;
  // Handicap à 2 issues (Asian Handicap, Écart de points) : "1 (-27,5)" → "Équipe 1 (-27,5)"
  const hcp = k.match(/^([12]) \(([+-]\d+(?:,\d+)?)\)$/);
  if (hcp) return `${side(hcp[1])} (${hcp[2]})`;
  return outcomeName;
}

// Écart de buts au format Betxtractor "1 (0:2)" : avance domicile:extérieur. Avec
// g = buts dom. − buts ext. et t = ext − dom : "1" ⇔ g > t, "X" ⇔ g = t, "2" ⇔ g < t.
export function goalDiffLabel(outcome: string, team1: string, team2: string): string | null {
  const m = outcome.match(/^([12X]) \((\d+):(\d+)\)$/);
  if (!m) return null;
  const t = Number(m[3]) - Number(m[2]);
  const buts = (n: number) => `${n} but${n > 1 ? 's' : ''}`;
  // Phrase pour "team marque au moins n buts de plus que l'adversaire"
  const atLeast = (team: string, n: number) =>
    n >= 2 ? `${team} gagne de ${buts(n)} ou +`
    : n === 1 ? `${team} gagne`
    : n === 0 ? `${team} ne perd pas`
    : `${team} ne perd pas ou perd de ${buts(-n)} max`;
  let label: string;
  if (m[1] === '1') label = atLeast(team1, t + 1);
  else if (m[1] === '2') label = atLeast(team2, 1 - t);
  else label = t > 0 ? `${team1} gagne de ${buts(t)} exactement`
    : t < 0 ? `${team2} gagne de ${buts(-t)} exactement`
    : 'Nul';
  return `${label} (${m[2]}:${m[3]})`;
}

export function getLegIndivOdds(data: any, leg: LegRef, site: string): number | null {
  const oddsMap = data?.[leg.eventKey]?.markets?.[leg.marketName]?.[leg.outcomeName];
  if (!oddsMap) return null;
  return getBackOddsGross(oddsMap[site]);
}

// Matchs d'un résultat par date, puis par nom.
export function sortedEventKeys(data: any, r: CoveringSetResult): string[] {
  return [...r.eventKeys].sort((a, b) => {
    const evA = data?.[a], evB = data?.[b];
    const tA = evA?.dateTime ? new Date(evA.dateTime).getTime() : Infinity;
    const tB = evB?.dateTime ? new Date(evB.dateTime).getTime() : Infinity;
    if (tA !== tB) return tA - tB;
    const nA = evA ? eventDisplayName(a, evA) : a;
    const nB = evB ? eventDisplayName(b, evB) : b;
    return nA.localeCompare(nB, 'fr', { sensitivity: 'base' });
  });
}

// Commission rate (in %) for a site. Looked up in sites-informations.json
// (commission_winning, stored as a fraction 0..1). Lecture directe — déduire la
// commission à partir des cotes odds_net est imprécis car odds_net est arrondi
// à quelques décimales dans les données (ex. 3 % réel sort à 2,9 %).
function extractCommissionPct(sitesInfo: any, bet: BetDetail): number {
  const entry = sitesInfo?.[bet.site];
  const c = (entry && typeof entry.commission_winning === 'number')
    ? entry.commission_winning
    : (sitesInfo?.default?.commission_winning ?? 0);
  return Math.max(0, Math.min(100, c * 100));
}

// Format nombre au style français (virgule, 2 décimales) attendu par
// calc-couverture / couv-seq côté inputs.
function fmtNumFr(n: number, d = 2): string {
  return n.toFixed(d).replace('.', ',');
}

// Intitulé texte d'un pari : "marché issue" par leg, joints par " + ".
function betLegsLabel(data: any, b: BetDetail): string {
  return b.legs
    .map(l => `${l.marketName} ${issueLabelText(data, l.outcomeName, l.eventKey)}`)
    .join(' + ');
}

// Intitulé préfixé du match : "Estonie vs Danemark - 1X2 Estonie", par leg.
function betLegsLabelWithEvent(data: any, b: BetDetail): string {
  return b.legs
    .map(l => {
      const ev = data?.[l.eventKey];
      const name = ev ? eventDisplayName(l.eventKey, ev) : l.eventKey;
      return `${name} - ${l.marketName} ${issueLabelText(data, l.outcomeName, l.eventKey)}`;
    })
    .join(' + ');
}

// Build a URL pointing to the couv-seq utility, pré-rempli avec le principal
// combiné comme placed bet et chaque cover (Back ou Lay) pré-remplie.
// Format : ?s=<LZString.compressToEncodedURIComponent(JSON compact)>.
// Cf. utilitaires/couv-seq/URL_STATE.md pour le schéma détaillé.
export function buildCouvSeqUrl(r: CoveringSetResult, ctx: LinkContext): string {
  const principal = r.bets.find(b => b.role === 'principal');
  if (!principal) return '';
  const covers = r.bets.filter(b => b.role === 'cover');
  if (!covers.length) return '';
  // couv-seq : un seul combiné et une couverture par sélection. Pas de lien pour plusieurs
  // combinés ou une couverture répartie sur plusieurs issues.
  if (r.bets.filter(b => b.role === 'principal').length > 1) return '';
  if (new Set(covers.map(c => c.seqStep)).size !== covers.length) return '';

  // Bet compact (omission des défauts : type="freebet", amount=50,
  // oddsMode="individual", totalOdd=null, odds=[null,null]).
  const bet: any = {};
  if (principal.betType === 'cash') bet.t = 'cash';
  if (principal.stake !== 50) bet.a = principal.stake;
  const odds = principal.legs.map(l => getLegIndivOdds(ctx.data, l, principal.site) ?? null);
  const isDefaultOdds = odds.length === 2 && odds.every(o => o == null);
  if (!isDefaultOdds) bet.o = odds;
  // Combiné boosté : couv-seq n'a pas de boost, mais ne se sert que de la cote totale
  // du pari placé. Mode « Cote totale » avec la cote boostée ; les cotes individuelles
  // (avant boost) restent pour l'information.
  const pct = boostPctOf(principal);
  if (pct != null) {
    bet.m = 'total';
    bet.to = Math.round(principal.odds * 10000) / 10000;
  }
  bet.w = principal.site;
  bet.i = betLegsLabel(ctx.data, principal)
    + (pct != null ? ` (boost +${fmtNumFrTrim(pct, 2)} %, cote avant boost ${fmtNumFrTrim(principal.oddsBase!, 4, 2)})` : '');

  // Covers compacts (omission : status="pending", backOdd=null, layOdd=null,
  // backComm=3, layComm=3, loss=null). La commission va sur la cote utilisée.
  const cc = covers.map(c => {
    const isLay = c.legs[0]?.betType === 'Lay';
    const commPct = extractCommissionPct(ctx.sitesInfo, c);
    const cov: any = {};
    if (isLay) cov.l = c.odds; else cov.b = c.odds;
    if (commPct !== 3) cov[isLay ? 'ml' : 'mb'] = commPct;
    cov.w = c.site;
    cov.i = betLegsLabelWithEvent(ctx.data, c).slice(0, 200);
    return cov;
  });

  const state: any = { v: 1 };
  if (covers.length !== 2) state.n = covers.length;
  state.b = [bet];
  // On garde tous les covers (pas de trim du trailing) : la longueur porte
  // l'info du nCovers voulu côté couv-seq via state.n.
  if (cc.length > 0) state.c = cc;

  const encoded = LZString.compressToEncodedURIComponent(JSON.stringify(state));
  return `${ctx.baseUrl}couv-seq/index.html?s=${encoded}`;
}

// Ce que calc-couverture doit garder fixe : le pari dont le montant est imposé, celui
// qui a fixé les mises du résultat.
//  - Séquentiel, Freebet : le premier principal (le combiné, le freebet).
//  - Cash simultané : le pari boosté s'il y en a un ; sinon, pour chaque contrainte de
//    montant, le pari principal (de son site) qui l'atteint de plus près, et parmi eux
//    celui de la contrainte la plus juste (c'est elle qui a fixé l'échelle, cf. scaleFor
//    du moteur).
//  - Mise totale : le Total seulement si tous les paris sont des principaux (le montant
//    est alors le Total de calc-couverture) ; avec des couvertures, le premier principal.
function calcCouvAnchor(r: CoveringSetResult, ctx: LinkContext): { fixedIdx: number | null; fixedTotal: number | null } {
  const principals = r.bets.map((_, i) => i).filter(i => r.bets[i].role === 'principal');
  const first = { fixedIdx: principals[0] ?? 0, fixedTotal: null };
  if (r.timing !== 'simult' || r.bets.some(b => b.betType === 'fb')) return first;
  const boosted = r.bets.findIndex(b => b.boosted);
  if (boosted >= 0) return { fixedIdx: boosted, fixedTotal: null };

  const pool = principals.length ? principals : r.bets.map((_, i) => i);
  const engaged = (i: number) => r.bets[i].liability ?? r.bets[i].stake;
  const given = (ctx.amountConstraints ?? []).filter(c => c.amount > 0);
  const constraints: AmountConstraint[] = given.length ? given : [{ mode: ctx.amountMode, amount: ctx.amount ?? 0 }];

  // `ratio` : montant atteint / montant demandé, 1 pour la contrainte qui a fixé les mises.
  let best: { ratio: number; fixedIdx: number | null; fixedTotal: number | null } | null = null;
  for (const c of constraints) {
    const idxs = c.site ? pool.filter(i => r.bets[i].site === c.site) : pool;
    if (!idxs.length) continue;
    let value: number;
    let fixedIdx: number | null = idxs[0];
    let fixedTotal: number | null = null;
    if (c.mode === 'mise_totale') {
      value = idxs.reduce((s, i) => s + engaged(i), 0);
      if (idxs.length > 1 && idxs.length === r.bets.length) { fixedIdx = null; fixedTotal = value; }
    } else {
      const measure = (i: number) => c.mode === 'mise_min_par_pari' ? engaged(i)
        : c.mode === 'profit_brut' ? engaged(i) * r.bets[i].odds
        : engaged(i) * (r.bets[i].odds - 1);
      fixedIdx = idxs.reduce((m, i) => (measure(i) < measure(m) - 1e-9 ? i : m), idxs[0]);
      value = measure(fixedIdx);
    }
    const ratio = c.amount > 0 ? value / c.amount : 1;
    if (!best || ratio < best.ratio - 1e-9) best = { ratio, fixedIdx, fixedTotal };
  }
  return best ? { fixedIdx: best.fixedIdx, fixedTotal: best.fixedTotal } : first;
}

// Boost d'un pari en % (gain net × (1 + boost %)), retrouvé à partir de la cote
// boostée et de la cote avant boost. null si le pari n'est pas boosté.
function boostPctOf(b: BetDetail): number | null {
  if (!b.boosted || !b.oddsBase || b.oddsBase <= 1) return null;
  const pct = ((b.odds - 1) / (b.oddsBase - 1) - 1) * 100;
  return isFinite(pct) && pct > 0 ? Math.round(pct * 100) / 100 : null;
}

// Nombre au style français sans zéros inutiles au-delà de `min` décimales
// ("20", "12,5", "3,885").
function fmtNumFrTrim(n: number, max: number, min = 0): string {
  let s = n.toFixed(max);
  if (s.includes('.')) s = s.replace(/0+$/, '');
  const dec = s.split('.')[1] ?? '';
  if (dec.length < min) s = n.toFixed(min);
  return s.replace(/\.$/, '').replace('.', ',');
}

// Intitulé de la colonne d'ajustement de calc-couverture (combinés boostés seulement).
const ADJUST_COL_LABEL = 'Combiné boosté : cote avant boost';

// Build a URL pointing to calc-couverture, avec une issue par sélection (les paris
// d'une même sélection sur plusieurs sites en sont les détails), quel que soit
// leur rôle : un résultat peut contenir plusieurs principaux (freebets,
// groupe obligatoire, ou tous les paris en cash simultané) et zéro cover.
// Format : ?s=<LZString.compressToEncodedURIComponent(JSON)>.
// Cf. utilitaires/calc-couverture/URL_STATE.md pour le schéma détaillé.
//
// Note : la mise en forme est un "best-effort" pour la vérification manuelle.
// Le modèle "1 bet = 1 issue" reflète bien la couverture (chaque issue = un
// scénario mutuellement exclusif). Pari freebet : option Freebet de calc-couverture
// activée (`g.fb`) et détail marqué `fb: 1` ; les cotes réelles sont transmises,
// calc-couverture retire lui-même 1 à la cote totale (mise non rendue).
//
// Une colonne de cotes par match (ordre chronologique), intitulée du nom du match
// (option « Intitulés » de calc-couverture) : chaque sélection va dans
// la colonne de son match, calc-couverture multipliant les colonnes et ignorant
// les cases vides.
//
// Pari boosté : option Boost de calc-couverture activée, cote avant boost et % de
// boost dans la même case (calc-couverture applique 1 + (cote − 1) × (1 + boost %)).
// Sur un seul match, dans la colonne du match. Combiné sur plusieurs matchs : le
// boost porte sur le gain du combiné entier, que le produit de cases boostées une à
// une ne donne pas ; la cote du combiné avant boost va donc dans la colonne
// d'ajustement, avec le boost, et les colonnes des matchs restent vides sur sa ligne.
export function buildCalcCouvUrl(r: CoveringSetResult, ctx: LinkContext): string {
  if (!r.bets.length) return '';
  const { fixedIdx, fixedTotal } = calcCouvAnchor(r, ctx);
  const eventCols = sortedEventKeys(ctx.data, r);
  const nEventCols = Math.max(1, eventCols.length);
  const colOf = (ek: string) => Math.max(0, eventCols.indexOf(ek));

  // Globaux : activer commissions, détails, sites, labels d'issue (et boost / freebet
  // si un pari l'est).
  const boostPcts = r.bets.map(boostPctOf);
  const g: any = { cm: 1, d: 1, ds: 1, il: 1 };
  if (boostPcts.some(p => p != null)) g.b = 1;
  if (r.bets.some(b => b.betType === 'fb')) g.fb = 1;

  // Cotes par colonne de match de chaque pari, et case d'ajustement éventuelle
  // (adj : valeur écrite dans la colonne d'ajustement, adjDigits : ses décimales).
  // oddsCol : colonne qui porte la commission et le boost (-1 = colonne d'ajustement).
  const plans = r.bets.map((b, i) => {
    const cols = new Map<number, string>();
    const firstCol = colOf(b.legs[0]?.eventKey ?? '');
    const pct = boostPcts[i];
    if (pct != null) {
      const base = fmtNumFrTrim(b.oddsBase!, 4, 2);
      if (new Set(b.legs.map(l => colOf(l.eventKey))).size <= 1) {
        cols.set(firstCol, base);
        return { cols, adj: null as string | null, oddsCol: firstCol };
      }
      return { cols, adj: base, oddsCol: -1 };
    }
    // Cotes réelles, freebet compris (calc-couverture retire 1 au total via `fb`).
    const legOdds = b.legs.map(l => (b.legs.length === 1 ? b.odds : getLegIndivOdds(ctx.data, l, b.site)));
    if (legOdds.some(x => x == null)) {
      cols.set(firstCol, fmtNumFr(b.odds));
      return { cols, adj: null, oddsCol: firstCol };
    }
    // Deux sélections du même match (cas théorique) : produit dans sa colonne.
    const byCol = new Map<number, number>();
    b.legs.forEach((l, k) => byCol.set(colOf(l.eventKey), (byCol.get(colOf(l.eventKey)) ?? 1) * legOdds[k]!));
    for (const [col, val] of byCol) cols.set(col, fmtNumFr(val));
    return { cols, adj: null, oddsCol: firstCol };
  });
  const adjBets = r.bets.filter((_, i) => plans[i].adj != null);
  const adjCol = adjBets.length ? nEventCols : -1;
  const nCols = nEventCols + (adjBets.length ? 1 : 0);

  const perBet = r.bets.map((b, i) => {
    const isLay = b.liability != null || b.legs[0]?.betType === 'Lay';
    const commPct = extractCommissionPct(ctx.sitesInfo, b);
    const legsLabel = betLegsLabel(ctx.data, b);
    const typeLabel = isLay ? 'Lay' : b.betType === 'fb' ? 'Freebet' : 'Cash';
    const pct = boostPcts[i];
    const realOdds = pct != null ? ` (boost +${fmtNumFrTrim(pct, 2)} %, cote boostée ${fmtNumFr(b.odds)})` : '';
    const iss: any = { l: `${typeLabel} · ${legsLabel}${realOdds}` };

    const o: string[] = Array(nCols).fill('');
    const m: string[] = Array(nCols).fill('');
    const bo: string[] = Array(nCols).fill('');
    const { cols, adj, oddsCol } = plans[i];
    const col = oddsCol < 0 ? adjCol : oddsCol;
    for (const [c, val] of cols) o[c] = val;
    if (adj != null) o[adjCol] = adj;
    if (commPct > 0) m[col] = fmtNumFr(commPct);
    if (pct != null) bo[col] = fmtNumFrTrim(pct, 2);

    const detail: any = { w: b.site, o };
    if (isLay) detail.t = 'l';
    else if (b.betType === 'fb') detail.fb = 1;
    if (m.some(x => x !== '')) detail.m = m;
    if (bo.some(x => x !== '')) detail.b = bo;
    return { key: b.legs.map(l => `${l.eventKey}|${l.marketName}|${l.outcomeName}|${l.betType}`).join('*'), iss, detail, stake: b.stake, fixed: i === fixedIdx, cover: b.role === 'cover' };
  });

  // Une issue par sélection : les paris d'une même sélection sur plusieurs sites (complément au
  // meilleur site, freebets de plusieurs sites en priorité 1) en sont les détails, dans l'ordre
  // du résultat. Issue fixe : tous ses détails gardent leur mise (calc-couverture les fige
  // d'office). Autre issue à plusieurs détails : le premier (le pari principal) est figé à sa
  // mise (« Fixe détail »), les suivants s'ajustent.
  const groups = new Map<string, typeof perBet>();
  for (const e of perBet) {
    const g = groups.get(e.key);
    if (g) g.push(e); else groups.set(e.key, [e]);
  }
  // Cash « Gagner » simultané avec principaux et couvertures (v7.22.0) : une issue de couvertures
  // seules rembourse la mise totale (0 €), donc non distribuée (`d: 0`) ; la perte est répartie
  // sur les issues des principaux. Avant, toutes distribuées : calc-couverture égalisait la perte.
  const coverZero = ctx.cashObjective === 'gagner' && r.timing === 'simult' && r.bets.every(b => b.betType === 'cash')
    && r.bets.some(b => b.role === 'principal') && r.bets.some(b => b.role === 'cover');
  const issues = [...groups.values()].map(g => {
    const iss = g[0].iss;
    if (coverZero && g.every(e => e.cover)) iss.d = 0;
    if (g.some(e => e.fixed)) {
      iss.f = 1;
      for (const e of g) e.detail.s = fmtNumFr(e.stake);
    } else if (g.length > 1) {
      g[0].detail.s = fmtNumFr(g[0].stake);
      g[0].detail.x = 1;
    }
    iss.dt = g.map(e => e.detail);
    return iss;
  });

  const calc: any = { i: issues };
  if (nCols > 1) calc.n = nCols;
  // Intitulé de chaque colonne de cotes : le nom de son match, puis l'ajustement.
  const colLabels = eventCols.map(ek => (ctx.data?.[ek] ? eventDisplayName(ek, ctx.data[ek]) : ek).slice(0, 200));
  if (adjBets.length) colLabels.push(ADJUST_COL_LABEL);
  if (colLabels.length === nCols) calc.cl = colLabels;
  if (fixedTotal !== null) calc.t = { s: fmtNumFr(fixedTotal), f: 1 };
  const state = { v: 1, g, c: [calc] };
  const encoded = LZString.compressToEncodedURIComponent(JSON.stringify(state));
  return `${ctx.baseUrl}calc-couverture/index.html?s=${encoded}`;
}

// Liens proposés pour un résultat : calc-couverture toujours, couv-seq pour les
// couvertures séquentielles multi-matchs.
export function resultLinks(r: CoveringSetResult, ctx: LinkContext): { calcCouverture?: string; couvSeq?: string } {
  const links: { calcCouverture?: string; couvSeq?: string } = {};
  const calc = buildCalcCouvUrl(r, ctx);
  if (calc) links.calcCouverture = calc;
  if (r.timing === 'seq' && r.nMatches >= 2) {
    const seq = buildCouvSeqUrl(r, ctx);
    if (seq) links.couvSeq = seq;
  }
  return links;
}
