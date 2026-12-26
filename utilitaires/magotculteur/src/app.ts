import EngineWorker from './worker.ts?worker';
import { collectSites, eventDisplayName, formatDate, getBackOdds, getLayInfo, resultEventLabel, substituteRisk } from './engine';
import bugOffUrl from '../../../assets/icons/bug-off.svg?url';
import bugUrl from '../../../assets/icons/bug.svg?url';
import * as Links from './links';
import type { AllResults, CoveringSetResult, BetDetail, LegRef, WorkerOutMessage, EngineOpts, CoverageRule, SiteConfig, Mission, AmountMode, AmountConstraint, CashObjective, SeqTiming } from './types';

// ===== STATE =====
let _data: any = null;
let _results: AllResults = [];
let _filteredResults: AllResults = [];
let _coverageRules: CoverageRule[] = [];
let _sitesInfo: any = null;
// Séquentiel : durées des matchs par sport (assets/sport-durations.json) et version personnalisée
// (roue crantée de « Méthodes de placement », sauvegardée dans les préférences).
let _seqTimingDefault: SeqTiming | null = null;
let _seqTimingCustom: SeqTiming | null = null;
const seqTiming = (): SeqTiming | null => _seqTimingCustom ?? _seqTimingDefault;
let _workers: Worker[] = [];
let _visibleCount = 50;
let _colFilters: Record<string, any> = {};
let _cfpOpenCol: string | null = null;
type SortCol = 'result' | 'date' | 'taux';
let _sort: { col: SortCol; dir: 'asc' | 'desc' } = { col: 'result', dir: 'desc' };

// Config state
let _betType: 'fb' | 'cash' = 'fb';
let _advancedMode = false;

// Simple mode
let _simpleSite = '';
// Site principal choisi par l'utilisateur (sauvegardé) : reste préféré même si un JSON
// sans ce site a été chargé entre-temps.
let _preferredSimpleSite = '';
let _simpleAmountMode: 'mise_totale' | 'mise_min_par_pari' | 'profit_net_min' | 'profit_brut' = 'mise_totale';
let _simpleAmount = 10;
let _simpleCashObjective: 'gagner' | 'miser' | 'perdre' = 'miser';
let _simpleCoteMin = 0;
let _simpleCoteMinSel = 0;
let _simpleBoostPct = 0; // 0 = pas de boost ; sinon % de boost sur gain net d'une issue

// Advanced mode — per site
let _advSites: Record<string, {
  freebetAmount: number;
  freebetPriority: 1 | 2 | 3;
  missions: Mission[];
}> = {};

// General params
let _allowedNLegs = new Set([1, 2, 3]);
let _allowSeq = true;
let _allowSimult = true;
let _allowUni = true;
let _allowMulti = true;
let _allowSym = true;
let _allowAsymLight = false;
let _allowAsym = false;
let _savedMethods: { seq: boolean; simult: boolean; sym: boolean; asymLight: boolean; asym: boolean } | null = null;
// Mission garantie / Mission ou remboursé (v7.19.0) : choix de l'utilisateur, conservé même
// quand la paire est grisée (Freebet, Miser) ; au moins une des deux cochée.
let _allowMissionGuaranteed = true;
let _allowMissionConditional = true;
// Pills des résultats (les deux cases cochées) : catégories affichées, remises à zéro à chaque calcul.
let _mcovPillsShown = false;
let _mcovPills = { guaranteed: true, conditional: true };
// Mission ou remboursé : issues max. à la mission par site (v7.24.0), 0 = pas de limite.
let _maxMissionIssues = 0;
// Mises minimales par site (v7.24.0) : défauts dans assets/sites-informations.json (`min_stake`),
// valeurs modifiées par l'utilisateur (null = pas de minimum, efface un défaut), case à cocher.
let _minStakesOn = true;
let _minStakesCustom: Record<string, number | null> = {};

// ===== PREFS =====
const PREFS_KEY = 'ff_prefs_v2';

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      betType: _betType,
      advancedMode: _advancedMode,
      simpleSite: _preferredSimpleSite || _simpleSite,
      simpleAmountMode: _simpleAmountMode,
      simpleAmount: _simpleAmount,
      simpleCashObjective: _simpleCashObjective,
      simpleCoteMin: _simpleCoteMin,
      simpleCoteMinSel: _simpleCoteMinSel,
      simpleBoostPct: _simpleBoostPct,
      allowedNLegs: [..._allowedNLegs],
      allowSeq: _savedMethods ? _savedMethods.seq : _allowSeq,
      allowSimult: _savedMethods ? _savedMethods.simult : _allowSimult,
      allowUni: _allowUni, allowMulti: _allowMulti,
      allowSym: _savedMethods ? _savedMethods.sym : _allowSym,
      allowAsymLight: _savedMethods ? _savedMethods.asymLight : _allowAsymLight,
      allowAsym: _savedMethods ? _savedMethods.asym : _allowAsym,
      allowMissionGuaranteed: _allowMissionGuaranteed,
      allowMissionConditional: _allowMissionConditional,
      maxMissionIssues: _maxMissionIssues,
      minStakesOn: _minStakesOn,
      minStakesCustom: _minStakesCustom,
      // Mode avancé : config de tous les sites déjà configurés, y compris ceux absents
      // du JSON courant (retrouvée quand le site revient).
      advSites: _advSites,
      seqTiming: _seqTimingCustom,
    }));
  } catch {}
}

// Relit la config du mode avancé sauvegardée, en ignorant les entrées mal formées.
// Remplit l'objet existant : window._advSites pointe dessus.
function restoreAdvSites(saved: any) {
  if (!saved || typeof saved !== 'object') return;
  for (const [site, cfg] of Object.entries(saved) as [string, any][]) {
    if (!cfg || typeof cfg !== 'object') continue;
    _advSites[site] = {
      freebetAmount: Number(cfg.freebetAmount) >= 0 ? Number(cfg.freebetAmount) : 0,
      freebetPriority: [1, 2, 3].includes(cfg.freebetPriority) ? cfg.freebetPriority : 3,
      missions: Array.isArray(cfg.missions) ? cfg.missions.filter((m: any) => m && typeof m === 'object' && m.id) : [],
    };
  }
}

function loadPrefs(): Record<string, any> {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; }
}

// ===== HELPERS =====

function siteHasFb(name: string): boolean {
  const entry = _sitesInfo?.[name];
  if (entry && 'has_fb' in entry) return entry.has_fb;
  return _sitesInfo?.default?.has_fb ?? true;
}

function esc(s: any): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Argument chaîne d'un handler inline (onclick="f(${jsArg(x)})") : littéral JS (JSON)
// puis échappé pour l'attribut. esc() seul ne suffit pas : le navigateur décode
// l'attribut avant d'exécuter le JS, une apostrophe y fermerait la chaîne.
function jsArg(s: any): string {
  return esc(JSON.stringify(String(s)));
}

// Nombre affiché à la française : virgule décimale, espace insécable entre les milliers (v7.27.1) : 3345565.07 → « 3 345 565,07 »
function fmt(n: number, d = 2): string {
  const [int, dec] = Number(n).toFixed(d).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return dec !== undefined ? `${grouped},${dec}` : grouped;
}

function rateClass(rate: number, isCash: boolean): string {
  if (isCash) {
    // En Cash, le taux est un taux de retour (TRJ, ~95 %) : perte de 3 % / 7 % max.
    if (rate >= 0.97) return 'ff-rate-good';
    if (rate >= 0.93) return 'ff-rate-ok';
    return 'ff-rate-bad';
  }
  if (rate >= 0.75) return 'ff-rate-good';
  if (rate >= 0.55) return 'ff-rate-ok';
  return 'ff-rate-bad';
}

function isExchangeSite(name: string): boolean {
  if (!_sitesInfo) return false;
  for (const [key, val] of Object.entries(_sitesInfo) as [string, any][]) {
    if (key === 'default') continue;
    if ((val as any).type === 'Exchange' && name.toLowerCase().includes(key.toLowerCase())) return true;
  }
  return false;
}

function sitePill(name: string, isLay = false): string {
  const isExch = isExchangeSite(name);
  const layClass = isLay && isExch ? ' ff-site-pill--lay' : '';
  const label = isExch ? `${esc(name)} ${isLay ? 'Lay' : 'Back'}` : esc(name);
  return `<span class="ff-site-pill${layClass}" data-site="${esc(name.toLowerCase())}">${label}</span>`;
}

function miseTag(type: 'fb' | 'cash'): string {
  return type === 'fb'
    ? `<span class="ff-mise-tag ff-mise-tag--fb">Freebet</span>`
    : `<span class="ff-mise-tag ff-mise-tag--cash">Cash</span>`;
}

function resolveIssueLabel(outcomeName: string, eventKey: string): string {
  return esc(issueLabelText(outcomeName, eventKey));
}

// Version texte brut (non échappée) de resolveIssueLabel.
function issueLabelText(outcomeName: string, eventKey: string): string {
  return Links.issueLabelText(_data, outcomeName, eventKey);
}

function getLegIndivOdds(leg: LegRef, site: string): number | null {
  return Links.getLegIndivOdds(_data, leg, site);
}

function linkContext(): Links.LinkContext {
  // Réglages passés au moteur : en mode avancé, le montant vient des missions, pas du mode simple.
  const { amountMode, amount, amountConstraints, cashObjective } = buildEngineOpts();
  return { data: _data, sitesInfo: _sitesInfo, amountMode, amount, amountConstraints, cashObjective, baseUrl: '../' };
}

// ===== BUILD ENGINE OPTS =====

// Mode avancé : réglages globaux du moteur tirés des freebets et des missions des sites,
// à la place des réglages (cachés) du mode simple.
//  - Freebet : montant = freebets des sites en priorité 1 (à défaut 2), « mise totale ».
//  - Cash : missions de référence = obligatoires (à défaut optionnelles), une contrainte
//    de montant chacune (la plus exigeante fixe les mises) ; objectif commun des missions,
//    « Miser » s'ils diffèrent.
//  - Cotes min. : celles de chaque mission (contrôlées par mission), pas de filtre global.
//  - Pas de boost.
interface AdvancedParams {
  amountMode: AmountMode;
  amount: number;
  cashObjective: CashObjective;
  amountConstraints?: AmountConstraint[];
  error?: string; // calcul impossible
  note?: string;  // calcul possible, choix à signaler
}

const MISSION_AMOUNT_MODE: Record<Mission['montantMode'], AmountMode> = {
  mise_min: 'mise_min_par_pari',
  profit_net_min: 'profit_net_min',
  profit_brut: 'profit_brut',
  // Mise totale sur le site (v7.28.0) : toutes les mises principales du site font le montant
  mise_totale: 'mise_totale',
};

function deriveAdvancedParams(sites: Record<string, SiteConfig>): AdvancedParams {
  const entries = Object.entries(sites);
  if (_betType === 'fb') {
    const sumPrio = (p: number) => entries
      .filter(([s, c]) => c.freebetPriority === p && c.freebetAmount > 0 && siteHasFb(s))
      .reduce((t, [, c]) => t + c.freebetAmount, 0);
    const amount = sumPrio(1) || sumPrio(2);
    return {
      amountMode: 'mise_totale', amount, cashObjective: 'miser',
      ...(amount > 0 ? {} : { error: 'Mode avancé : indiquez un freebet disponible sur au moins un site (priorité 1 ou 2).' }),
    };
  }

  const all = entries.flatMap(([site, c]) => c.missions.map(m => ({ site, m })));
  const oblig = all.filter(x => x.m.importance === 'obligatoire');
  const refs = (oblig.length ? oblig : all).filter(x => x.m.montant > 0);
  if (!refs.length) {
    return {
      amountMode: 'mise_min_par_pari', amount: 0, cashObjective: 'miser',
      error: 'Mode avancé : ajoutez une mission avec un montant pour fixer les mises.',
    };
  }
  const amountConstraints: AmountConstraint[] = refs.map(({ site, m }) => ({
    mode: MISSION_AMOUNT_MODE[m.montantMode] ?? 'mise_min_par_pari', amount: m.montant, site,
  }));
  const objectives = [...new Set(refs.map(x => x.m.objectif || 'miser'))];
  const cashObjective: CashObjective = objectives.length === 1 ? objectives[0] : 'miser';
  // Montant principal (chemins qui n'en gèrent qu'un, cf. séquentiel « Miser ») : la plus
  // grande mise minimale, sinon la première contrainte.
  const primary = amountConstraints.filter(c => c.mode === 'mise_min_par_pari').sort((a, b) => b.amount - a.amount)[0]
    ?? amountConstraints[0];
  return {
    amountMode: primary.mode, amount: primary.amount, cashObjective, amountConstraints,
    ...(objectives.length > 1 ? { note: 'Missions avec des objectifs différents : objectif « Miser » utilisé.' } : {}),
  };
}

function buildEngineOpts(): EngineOpts {
  const sites: Record<string, SiteConfig> = {};

  if (_advancedMode) {
    // Seulement les sites du JSON chargé : une mission obligatoire mémorisée pour un
    // site absent bloquerait tous les résultats.
    for (const site of _data ? collectSites(_data) : []) {
      const cfg = _advSites[site] ?? { freebetAmount: 0, freebetPriority: 3 as const, missions: [] };
      sites[site] = {
        freebetAmount: cfg.freebetAmount,
        freebetPriority: cfg.freebetPriority,
        missions: cfg.missions,
      };
    }
  } else {
    // Simple mode: build a single-site config from simple mode settings
    if (_data) {
      const allSites = collectSites(_data);
      for (const s of allSites) {
        if (s === _simpleSite && _betType === 'fb' && siteHasFb(s)) {
          sites[s] = { freebetAmount: _simpleAmount, freebetPriority: 1, missions: [] };
        } else if (s === _simpleSite && _betType === 'cash') {
          // Obligatory cash site: add a default mission
          sites[s] = {
            freebetAmount: 0, freebetPriority: 3,
            missions: [{
              id: 'simple_main',
              number: 1,
              importance: 'obligatoire',
              montantMode: (_simpleAmountMode === 'mise_totale' || _simpleAmountMode === 'mise_min_par_pari') ? 'mise_min' : _simpleAmountMode,
              // Pour mise_totale : montant=0 car l'amount est déjà appliqué
              // dans makeSimultResult via opts.amount. La mission sert uniquement
              // à marquer le site comme obligatoire.
              montant: _simpleAmountMode === 'mise_totale' ? 0 : _simpleAmount,
              objectif: _simpleCashObjective,
              coteMin: _simpleCoteMin,
              coteMinParSelection: _simpleCoteMinSel,
              nbCombinesMin: 1,
            }],
          };
        } else {
          sites[s] = { freebetAmount: 0, freebetPriority: 3, missions: [] };
        }
      }
    }
  }

  return {
    coverageRules: _coverageRules,
    betType: _betType,
    sites,
    allowedNLegs: [..._allowedNLegs],
    ...(_advancedMode ? (() => {
      const { amountMode, amount, cashObjective, amountConstraints } = deriveAdvancedParams(sites);
      return {
        amountMode, amount, cashObjective,
        ...(amountConstraints ? { amountConstraints } : {}),
        coteMin: 0, coteMinParSelection: 0, boostPct: 0, boostSite: undefined,
      };
    })() : {
      amountMode: _simpleAmountMode,
      amount: _simpleAmount,
      cashObjective: _simpleCashObjective,
      coteMin: _simpleCoteMin,
      coteMinParSelection: _simpleCoteMinSel,
      boostPct: _betType === 'cash' ? _simpleBoostPct : 0,
      boostSite: _betType === 'cash' && _simpleBoostPct > 0 ? _simpleSite : undefined,
    }),
    allowSeq: _allowSeq,
    allowSimult: _allowSimult,
    allowUni: _allowUni,
    allowMulti: _allowMulti,
    allowSym: _allowSym,
    allowAsymLight: _allowAsymLight,
    allowAsym: _allowAsym,
    // Paire grisée : les deux catégories (le choix sauvegardé ne s'applique pas).
    allowMissionGuaranteed: !missionCoverageAvailable() || _allowMissionGuaranteed,
    allowMissionConditional: !missionCoverageAvailable() || _allowMissionConditional,
    ...(maxMissionIssuesActive() ? { maxMissionIssuesPerSite: _maxMissionIssues } : {}),
    ...(minStakesOpt() ? { minStakes: minStakesOpt()! } : {}),
    ...(seqTiming() ? { seqTiming: seqTiming()! } : {}),
  };
}

// Issues max. à la mission par site : seulement si « Mission ou remboursé » est disponible et coché.
function maxMissionIssuesActive(): boolean {
  return _maxMissionIssues > 0 && missionCoverageAvailable() && _allowMissionConditional;
}

// « Mission garantie / Mission ou remboursé » n'a de sens qu'en Cash, objectif Gagner ou
// Perdre (mode avancé : objectif retenu des missions, porté par une mission obligatoire).
// En Miser, placer le pari suffit : la mission est toujours garantie.
function missionCoverageAvailable(): boolean {
  if (_betType !== 'cash') return false;
  if (!_advancedMode) return _simpleCashObjective === 'gagner' || _simpleCashObjective === 'perdre';
  const sites: Record<string, SiteConfig> = {};
  for (const s of _data ? collectSites(_data) : Object.keys(_advSites)) {
    if (_advSites[s]) sites[s] = _advSites[s];
  }
  const { cashObjective } = deriveAdvancedParams(sites);
  return (cashObjective === 'gagner' || cashObjective === 'perdre')
    && Object.values(sites).some(c => c.missions.some(m => m.importance === 'obligatoire' && m.objectif === cashObjective));
}

// ===== MISES MINIMALES PAR SITE (v7.24.0) =====

// Mise minimale par défaut d'un site : `min_stake` de assets/sites-informations.json.
function defaultMinStake(site: string): number | null {
  const v = _sitesInfo?.[site]?.min_stake;
  return typeof v === 'number' && v > 0 ? v : null;
}

// Mise minimale retenue : la valeur modifiée si elle existe (null = pas de minimum), sinon le défaut.
function minStakeOf(site: string): number | null {
  return site in _minStakesCustom ? _minStakesCustom[site] : defaultMinStake(site);
}

// Sites affichés : ceux du JSON chargé, plus ceux qui ont un minimum par défaut ou modifié.
function minStakeSites(): string[] {
  const set = new Set<string>(_data ? collectSites(_data) : []);
  for (const s of Object.keys(_sitesInfo ?? {})) if (s !== 'default' && defaultMinStake(s) != null) set.add(s);
  for (const s of Object.keys(_minStakesCustom)) set.add(s);
  return [...set].sort((a, b) => a.localeCompare(b));
}

// EngineOpts.minStakes : minimums > 0, null si la case est décochée ou s'il n'y en a aucun.
function minStakesOpt(): Record<string, number> | null {
  if (!_minStakesOn) return null;
  const out: Record<string, number> = {};
  for (const s of minStakeSites()) {
    const m = minStakeOf(s);
    if (m != null && m > 0) out[s] = m;
  }
  return Object.keys(out).length ? out : null;
}

function setMinStakesEnabled(val: boolean) {
  _minStakesOn = val;
  resetResults();
  savePrefs();
  updateMinStakesStatus();
}

// Valeur saisie : vide ou 0 = pas de minimum. Égale au défaut : plus considérée comme modifiée.
function setMinStake(site: string, val: string) {
  const n = parseFloat(String(val).replace(',', '.'));
  const v = isFinite(n) && n > 0 ? n : null;
  if (v === defaultMinStake(site)) delete _minStakesCustom[site];
  else _minStakesCustom[site] = v;
  resetResults();
  savePrefs();
  updateMinStakesStatus();
}

function resetMinStakes() {
  _minStakesCustom = {};
  resetResults();
  savePrefs();
  renderMinStakes();
}

function openMinStakes() {
  const dlg = document.getElementById('ff-min-stakes-dialog') as HTMLDialogElement | null;
  if (!dlg) return;
  renderMinStakes();
  dlg.showModal();
}

function closeMinStakes() {
  (document.getElementById('ff-min-stakes-dialog') as HTMLDialogElement | null)?.close();
}

function renderMinStakes() {
  const body = document.getElementById('ff-min-stakes-body');
  if (!body) return;
  const sites = minStakeSites();
  const rows = sites.map(s => {
    const def = defaultMinStake(s);
    const cur = minStakeOf(s);
    return `
    <tr>
      <td>${esc(s)}</td>
      <td><input type="number" min="0" step="0.5" value="${cur ?? ''}" placeholder="—" oninput="setMinStake(${jsArg(s)}, this.value)" /></td>
      <td>${def != null ? `défaut : ${fmt(def, def % 1 ? 2 : 0)} €` : ''}</td>
    </tr>`;
  }).join('');
  body.innerHTML = `
    <p class="ff-seq-timing-help">Chaque pari placé sur un site (principal ou couverture, Back ou Lay) mise au moins ce montant : sinon, toutes les mises du résultat sont relevées d'autant (perte relevée en proportion). En mise totale, un résultat qui ne les respecte pas est écarté. Vide = pas de minimum. Les valeurs modifiées sont gardées dans le navigateur.</p>
    ${sites.length ? `<table class="ff-seq-timing-table ff-min-stakes-table">
      <thead><tr><th>Site</th><th>Mise min. (€)</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : '<p class="ff-no-sites">Chargez un JSON pour voir les sites.</p>'}
    <p id="ff-min-stakes-status" class="ff-seq-timing-help"></p>`;
  updateMinStakesStatus();
}

// Résumé sous la case, état du dialogue et de la roue crantée.
function updateMinStakesStatus() {
  const custom = Object.keys(_minStakesCustom).length > 0;
  const status = document.getElementById('ff-min-stakes-status');
  if (status) status.textContent = custom ? 'Valeurs personnalisées.' : 'Valeurs par défaut.';
  document.getElementById('ff-min-stakes-btn')?.classList.toggle('ff-gear-btn--custom', custom);
  const summary = document.getElementById('ff-min-stakes-summary');
  if (!summary) return;
  // Sites du JSON chargé seulement (tous sans JSON).
  const shown = _data ? collectSites(_data) : minStakeSites();
  const list = shown.map(s => [s, minStakeOf(s)] as const).filter(([, m]) => m != null && m > 0)
    .map(([s, m]) => `${s} : ${fmt(m!, m! % 1 ? 2 : 0)} €`);
  summary.textContent = list.length ? list.join(' · ') : 'Aucune mise minimale pour ces sites.';
  summary.classList.toggle('ff-toggle-label--disabled', !_minStakesOn);
}

// ===== ISSUES MAX. À LA MISSION PAR SITE (v7.24.0) =====

function setMaxMissionIssues(val: string) {
  const n = parseInt(val, 10);
  _maxMissionIssues = isFinite(n) && n > 0 ? n : 0;
  resetResults();
  savePrefs();
}

// Grisé (et ignoré) sans « Mission ou remboursé » disponible et coché.
function updateMaxMissionIssuesAvailability() {
  const on = missionCoverageAvailable() && _allowMissionConditional;
  const input = document.getElementById('ff-mcov-max') as HTMLInputElement | null;
  if (input) {
    input.disabled = !on;
    if (document.activeElement !== input) input.value = _maxMissionIssues > 0 ? String(_maxMissionIssues) : '';
  }
  document.getElementById('ff-mcov-max-wrap')?.classList.toggle('ff-mcov-max--disabled', !on);
}

// ===== DURÉES DES MATCHS (séquentiel) =====

function openSeqTiming() {
  const dlg = document.getElementById('ff-seq-timing-dialog') as HTMLDialogElement | null;
  if (!dlg) return;
  renderSeqTiming();
  dlg.showModal();
}

function closeSeqTiming() {
  (document.getElementById('ff-seq-timing-dialog') as HTMLDialogElement | null)?.close();
}

// Modifie la table effective (copie personnalisée créée au premier changement).
function editSeqTiming(fn: (t: SeqTiming) => void, rerender = false) {
  const base = seqTiming();
  if (!base) return;
  const t: SeqTiming = _seqTimingCustom ?? JSON.parse(JSON.stringify(base));
  fn(t);
  _seqTimingCustom = t;
  resetResults();
  savePrefs();
  if (rerender) renderSeqTiming();
  else updateSeqTimingStatus();
}

const minutesOrNull = (v: string): number | null => {
  const n = parseFloat(v);
  return isFinite(n) && n > 0 ? n : null;
};

function setSeqSportField(idx: number, field: 'name' | 'full' | 'half', val: string) {
  editSeqTiming(t => {
    const row = idx < 0 ? t.default : t.sports[idx];
    if (!row) return;
    if (field === 'name' && idx >= 0) (row as SeqTiming['sports'][number]).name = val.trim();
    else if (field === 'full') { const m = minutesOrNull(val); if (m != null) row.full = m; }
    else if (field === 'half') row.half = minutesOrNull(val);
  });
}

function setSeqMargin(val: string) {
  editSeqTiming(t => { const n = parseFloat(val); t.marginMinutes = isFinite(n) && n >= 0 ? n : 0; });
}

function addSeqSport() {
  editSeqTiming(t => { t.sports.push({ name: '', aliases: [], full: 120, half: null }); }, true);
}

function removeSeqSport(idx: number) {
  editSeqTiming(t => { t.sports.splice(idx, 1); }, true);
}

function resetSeqTiming() {
  _seqTimingCustom = null;
  resetResults();
  savePrefs();
  renderSeqTiming();
}

function updateSeqTimingStatus() {
  const el = document.getElementById('ff-seq-timing-status');
  if (el) el.textContent = _seqTimingCustom ? 'Valeurs personnalisées.' : 'Valeurs par défaut.';
  document.getElementById('ff-seq-timing-btn')?.classList.toggle('ff-gear-btn--custom', !!_seqTimingCustom);
}

function renderSeqTiming() {
  const body = document.getElementById('ff-seq-timing-body');
  const t = seqTiming();
  if (!body) return;
  if (!t) { body.innerHTML = '<p class="ff-no-sites">Durées indisponibles (assets/sport-durations.json).</p>'; return; }
  const num = (v: number | null, oninput: string, ph = '') =>
    `<input type="number" min="1" step="5" value="${v ?? ''}" placeholder="${ph}" oninput="${oninput}" />`;
  const rows = t.sports.map((s, i) => `
    <tr>
      <td><input type="text" value="${esc(s.name)}" placeholder="Sport" oninput="setSeqSportField(${i}, 'name', this.value)" title="Nom du sport (tel qu'écrit dans les données${s.aliases.length ? ', ou : ' + esc(s.aliases.join(', ')) : ''})" /></td>
      <td>${num(s.full, `setSeqSportField(${i}, 'full', this.value)`)}</td>
      <td>${num(s.half, `setSeqSportField(${i}, 'half', this.value)`, '—')}</td>
      <td><button class="ff-adv-mission-del" onclick="removeSeqSport(${i})" title="Supprimer">✕</button></td>
    </tr>`).join('');
  body.innerHTML = `
    <p class="ff-seq-timing-help">En séquentiel, le match suivant d'un combiné doit commencer une fois le résultat du précédent connu : durée ci-dessous après son coup d'envoi (« 1re mi-temps » pour les marchés de 1re mi-temps, ex. 1X2 MT1), plus la marge.</p>
    <table class="ff-seq-timing-table">
      <thead><tr><th>Sport</th><th>Fin du match (min)</th><th>1re mi-temps (min)</th><th></th></tr></thead>
      <tbody>
        ${rows}
        <tr class="ff-seq-timing-default">
          <td>Autres sports</td>
          <td>${num(t.default.full, `setSeqSportField(-1, 'full', this.value)`)}</td>
          <td>${num(t.default.half, `setSeqSportField(-1, 'half', this.value)`, '—')}</td>
          <td></td>
        </tr>
      </tbody>
    </table>
    <button class="ff-adv-add-mission" onclick="addSeqSport()">+ Sport</button>
    <div class="ff-seq-timing-margin">
      <label for="ff-seq-margin">Marge (min)</label>
      <input type="number" id="ff-seq-margin" min="0" step="5" value="${t.marginMinutes}" oninput="setSeqMargin(this.value)" />
    </div>
    <p id="ff-seq-timing-status" class="ff-seq-timing-help"></p>`;
  updateSeqTimingStatus();
}

// ===== RESULT TABLE HELPERS =====

function resultMethodLabel(r: CoveringSetResult): string {
  const timing = r.timing === 'seq' ? 'Séq.' : 'Simult.';
  const placement = r.placement === 'uni' ? 'Uni' : 'Multi';
  const sym = r.symmetry === 'sym' ? 'Sym.' : r.symmetry === 'asym-light' ? 'Asym. lég.' : 'Asym.';
  return `${timing} · ${placement} · ${sym}`;
}

function sortedEventKeys(r: CoveringSetResult): string[] {
  return Links.sortedEventKeys(_data, r);
}

// [premier match, dernier match] en ms, ou null si aucun match n'a de date.
function resultTimeRange(r: CoveringSetResult): [number, number] | null {
  const ts = r.eventKeys
    .map(ek => _data?.[ek]?.dateTime ? new Date(_data[ek].dateTime).getTime() : NaN)
    .filter(t => !isNaN(t));
  return ts.length ? [Math.min(...ts), Math.max(...ts)] : null;
}

function resultDatesHtml(r: CoveringSetResult): string {
  return sortedEventKeys(r).map(ek => {
    const dt = _data?.[ek]?.dateTime;
    return `<span>${esc(dt ? formatDate(dt) : '—')}</span>`;
  }).join('');
}

function resultEventsHtml(r: CoveringSetResult): string {
  // Tournoi (golf) : nom du tournoi suivi du golfeur parié ; buteurs : match suivi du joueur parié
  return sortedEventKeys(r).map(ek => `<span>${esc(resultEventLabel(ek, _data?.[ek], r.bets))}</span>`).join('');
}

function resultMarketsHtml(r: CoveringSetResult): string {
  return sortedEventKeys(r).map(ek => {
    const mkts = [...new Set(r.bets.flatMap(b => b.legs.filter(l => l.eventKey === ek).map(l => l.marketName)))];
    return `<span>${esc(mkts.join(', ') || '—')}</span>`;
  }).join('');
}

// Sites supplémentaires (v7.27.0) : sites du cover set autres que le ou les sites principaux
// (ceux des paris « principal » ; à défaut, le site principal du mode simple).
function resultExtraSites(r: CoveringSetResult): string[] {
  const principal = new Set(r.bets.filter(b => b.role === 'principal').map(b => b.site));
  if (!principal.size && !_advancedMode && _simpleSite) principal.add(_simpleSite);
  return [...new Set(r.bets.map(b => b.site))].filter(s => !principal.has(s)).sort();
}

function siteNamePill(name: string): string {
  return `<span class="ff-site-pill" data-site="${esc(name.toLowerCase())}">${esc(name)}</span>`;
}

function resultExtraSitesHtml(r: CoveringSetResult): string {
  const sites = resultExtraSites(r);
  return sites.length ? sites.map(siteNamePill).join('') : '<span class="ff-td-muted">–</span>';
}

// Options du filtre « Autres sites » : tous les sites du JSON (et ceux des résultats, au cas où)
function extraSitesFilterOptions(): string[] {
  const all = new Set<string>(_data ? collectSites(_data) : []);
  for (const r of _results) for (const s of resultExtraSites(r)) all.add(s);
  return [...all].sort();
}

function resultOddsFor(r: CoveringSetResult, role: 'principal' | 'cover'): number[] {
  return r.bets.filter(b => b.role === role).map(b => b.odds);
}

function formatOddsRange(odds: number[]): string {
  if (!odds.length) return '–';
  const mn = Math.min(...odds), mx = Math.max(...odds);
  return Math.abs(mx - mn) < 0.01 ? fmt(mn) : `${fmt(mn)}\u2013${fmt(mx)}`;
}

function resultProfitDisplay(r: CoveringSetResult): { cls: string; text: string } {
  const p = r.profit;
  if (_betType === 'cash') {
    return { cls: p >= 0 ? 'pos' : 'neg', text: `${p >= 0 ? '+' : '\u2212'}${fmt(Math.abs(p))}\u00a0\u20ac` };
  }
  return { cls: 'pos', text: `+${fmt(p)}\u00a0\u20ac` };
}

// ===== DETAIL RENDERING =====

function missionLabel(site: string, missionId: string): string | null {
  const m = _advSites[site]?.missions.find(m => m.id === missionId);
  if (!m) return missionId === 'simple_main' ? `${site} #1` : null;
  return `${site} #${m.number}`;
}

// Montant crédité si ce pari gagne (« Gain » de la spécification) :
//  - Back cash : mise × cote (nette de commission sur un exchange, boostée si boost) ;
//  - Back freebet : mise × (cote − 1), la mise freebet n'est pas rendue ;
//  - Lay : liability rendue + mise × (1 − commission).
function betReturnIfWon(bet: BetDetail): number {
  const val = (l: LegRef) => _data?.[l.eventKey]?.markets?.[l.marketName]?.[l.outcomeName]?.[bet.site];
  if (bet.liability != null) {
    const c = getLayInfo(val(bet.legs[0]))?.c ?? 0;
    return bet.liability + bet.stake * (1 - c);
  }
  const odds = !bet.boosted && bet.legs.length === 1 ? (getBackOdds(val(bet.legs[0])) ?? bet.odds) : bet.odds;
  return bet.betType === 'fb' ? bet.stake * (odds - 1) : bet.stake * odds;
}

function buildBetDetailRow(bet: BetDetail, idx: number): string {
  const isLay = bet.liability != null;
  const stepLabel = bet.seqStep != null ? `Seq.\u00a0${bet.seqStep + 1}` : `Pari\u00a0${idx + 1}`;
  const roleClass = bet.role === 'principal' ? 'ff-betrow-badge--back' : 'ff-betrow-badge--cover';
  const roleLabel = bet.role === 'principal' ? stepLabel : `Couv.\u00a0${idx + 1}`;

  const missionLabels = (bet.satisfiedMissions ?? [])
    .map(id => missionLabel(bet.site, id))
    .filter((s): s is string => !!s);
  const missionsHtml = missionLabels.length
    ? `<div class="ff-betrow-missions">${missionLabels.map(l => `<span class="ff-mission-pill">${esc(l)}</span>`).join('')}</div>`
    : `<div class="ff-betrow-missions ff-betrow-missions--empty">\u2014</div>`;

  const legLines = bet.legs.map(l => {
    const evName = _data?.[l.eventKey] ? eventDisplayName(l.eventKey, _data[l.eventKey]) : l.eventKey;
    const issueLabel = resolveIssueLabel(l.outcomeName, l.eventKey);
    const indivOdds = bet.legs.length === 1 ? bet.odds : (getLegIndivOdds(l, bet.site) ?? bet.odds);
    const marketIssue = isLay
      ? `<strong>Lay ${esc(l.marketName)} ${issueLabel}</strong>`
      : `<strong>${esc(l.marketName)} ${issueLabel}</strong>`;
    return `<span class="ff-betrow-legline">${esc(evName)} \u2022 ${marketIssue} \u2022 ${fmt(indivOdds)}</span>`;
  }).join('');

  const liabilityStr = isLay
    ? ` \u2022 <strong>Liability\u00a0${fmt(bet.liability!)}\u00a0\u20ac</strong>`
    : '';
  const oddsDisplay = bet.boosted && bet.oddsBase != null
    ? `<strong>${fmt(bet.odds)}</strong> <span class="ff-boost-badge" title="Cote boost\u00e9e depuis ${fmt(bet.oddsBase)}">\u26a1 boost</span>`
    : `${fmt(bet.odds)}`;
  const summaryLine = `${sitePill(bet.site, isLay)} \u2022 ${oddsDisplay} \u2022 ${miseTag(bet.betType)} Mise <strong>${fmt(bet.stake)}\u00a0\u20ac</strong>${liabilityStr}`;
  const grossGain = fmt(betReturnIfWon(bet));

  return `
  <div class="ff-betrow">
    <span class="ff-betrow-badge ${roleClass}">${esc(roleLabel)}</span>
    <div class="ff-betrow-body">
      ${legLines}
      <div class="ff-betrow-summary-row">
        <span class="ff-betrow-summary">${summaryLine}</span>
      </div>
    </div>
    <div class="ff-betrow-gain" title="Montant crédité si ce pari gagne (freebet : mise non rendue ; Lay : liability rendue + mise moins commission)">
      <span class="ff-betrow-gain-label">Gain</span>
      <span class="ff-betrow-gain-value">${grossGain}\u00a0\u20ac</span>
    </div>
    ${missionsHtml}
  </div>`;
}

function buildDetailContent(r: CoveringSetResult): string {
  const rows = r.bets.map((b, i) => buildBetDetailRow(b, i)).join('');
  const links: string[] = [];
  const { calcCouverture, couvSeq } = Links.resultLinks(r, linkContext());
  if (calcCouverture) {
    links.push(`<a class="ff-detail-action-link" href="${esc(calcCouverture)}" target="_blank" rel="noopener">Ouvrir dans Calc-couverture ↗</a>`);
  }
  if (couvSeq) {
    links.push(`<a class="ff-detail-action-link" href="${esc(couvSeq)}" target="_blank" rel="noopener">Ouvrir dans Couv-Seq ↗</a>`);
  }

  const header = links.length
    ? `<div class="ff-detail-actions">${links.join('')}</div>`
    : '';
  // Buteurs (v7.34.0) : remplaçant entré en jeu = Lay annulé par PIWIx, pari du bookmaker maintenu
  const atRisk = substituteRisk(_data, r.bets);
  const warning = atRisk.length
    ? `<p class="ff-detail-warning">⚠ ${esc(atRisk.join(', '))} : à parier seulement si titulaire. PIWIx annule le Lay d'un joueur qui ne commence pas le match, alors que le bookmaker garde le pari s'il entre en jeu : la mise peut être perdue sans couverture. Attendre les compositions (environ 1 h avant le match).</p>`
    : '';
  return `${header}${warning}<div class="ff-betlist">${rows}</div>`;
}

// ===== COLUMN FILTERS =====

const COL_FILTER_DEFS: Record<string, any> = {
  method: {
    type: 'set',
    label: 'Méthode',
    options: [
      { value: 'seq_uni_sym', label: 'Séq. · Uni · Sym.' },
      { value: 'seq_multi_sym', label: 'Séq. · Multi · Sym.' },
      { value: 'simult_uni_sym', label: 'Simult. · Uni · Sym.' },
      { value: 'simult_multi_sym', label: 'Simult. · Multi · Sym.' },
      { value: 'simult_uni_asym-light', label: 'Simult. · Uni · Asym. lég.' },
      { value: 'simult_multi_asym-light', label: 'Simult. · Multi · Asym. lég.' },
      { value: 'simult_uni_asym', label: 'Simult. · Uni · Asym.' },
      { value: 'simult_multi_asym', label: 'Simult. · Multi · Asym.' },
    ],
    getValue: (r: CoveringSetResult) => `${r.timing}_${r.placement}_${r.symmetry}`,
  },
  matches: {
    type: 'num',
    label: 'Matchs',
    getValue: (r: CoveringSetResult) => r.nMatches,
  },
  date: {
    type: 'date',
    label: 'Date (tous les matchs)',
    getValue: (r: CoveringSetResult) => resultTimeRange(r),
  },
  // Tous cochés par défaut ; un site décoché retire les cover sets qui l'utilisent en site supplémentaire
  extraSites: {
    type: 'sites',
    label: 'Autres sites',
    getValue: (r: CoveringSetResult) => resultExtraSites(r),
  },
  paris: {
    type: 'num',
    label: 'Paris',
    getValue: (r: CoveringSetResult) => r.bets.length,
  },
  cash: {
    type: 'num',
    label: 'Cash engagé',
    getValue: (r: CoveringSetResult) => r.totalCash,
  },
  coteOblig: {
    type: 'num',
    label: 'Cote min (sites oblig.)',
    getValue: (r: CoveringSetResult) => {
      const odds = resultOddsFor(r, 'principal');
      return odds.length ? Math.min(...odds) : null;
    },
  },
  coteAutres: {
    type: 'num',
    label: 'Cote min (autres)',
    getValue: (r: CoveringSetResult) => {
      const odds = resultOddsFor(r, 'cover');
      return odds.length ? Math.min(...odds) : null;
    },
  },
  result: {
    type: 'num',
    label: 'Résultat',
    getValue: (r: CoveringSetResult) => r.profit,
  },
  taux: {
    type: 'num',
    label: 'Taux (%)',
    getValue: (r: CoveringSetResult) => r.rate * 100,
  },
};

function isColFilterActive(col: string): boolean {
  const f = _colFilters[col];
  if (!f) return false;
  if (f.type === 'num') return f.min !== null || f.max !== null || f.exact !== null;
  if (f.type === 'set') return f.values.size > 0 && f.values.size < COL_FILTER_DEFS[col]?.options?.length;
  if (f.type === 'date') return f.from !== null || f.to !== null;
  if (f.type === 'sites') return f.excluded.size > 0;
  return false;
}

// ms → valeur d'un <input type="datetime-local"> (heure locale, "YYYY-MM-DDTHH:mm")
function toDatetimeLocal(ms: number | null | undefined): string {
  if (ms == null) return '';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function passesColFilters(r: CoveringSetResult): boolean {
  for (const [col, f] of Object.entries(_colFilters)) {
    const def = COL_FILTER_DEFS[col];
    if (!def) continue;
    const val = def.getValue(r);
    if (val === null || val === undefined) continue;
    if (f.type === 'num') {
      if (f.exact !== null && Math.abs(val - f.exact) > 0.005) return false;
      if (f.exact === null && f.min !== null && val < f.min) return false;
      if (f.exact === null && f.max !== null && val > f.max) return false;
    } else if (f.type === 'set') {
      if (!f.values.has(String(val))) return false;
    } else if (f.type === 'date') {
      const [first, last] = val as [number, number];
      if (f.from !== null && first < f.from) return false;
      if (f.to !== null && last > f.to) return false;
    } else if (f.type === 'sites') {
      if ((val as string[]).some(s => f.excluded.has(s))) return false;
    }
  }
  return true;
}

function clearColFilter(col: string) { delete _colFilters[col]; closeColFilterPopover(); renderPage(); }
function clearAllColFilters() { _colFilters = {}; closeColFilterPopover(); renderPage(); }

function applyColFilterFromPopover(col: string) {
  const def = COL_FILTER_DEFS[col];
  if (def.type === 'num') {
    const parse = (id: string) => { const v = (document.getElementById(id) as HTMLInputElement)?.value.trim(); return v === '' || v == null ? null : parseFloat(v); };
    const min = parse('ff-cfp-min'), max = parse('ff-cfp-max'), exact = parse('ff-cfp-exact');
    if (min === null && max === null && exact === null) delete _colFilters[col];
    else _colFilters[col] = { type: 'num', min, max, exact };
  } else if (def.type === 'set') {
    const checked = new Set([...document.querySelectorAll('#ff-cfp-body input[type=checkbox]:checked')].map(cb => (cb as HTMLInputElement).value));
    if (checked.size === 0 || checked.size === def.options.length) delete _colFilters[col];
    else _colFilters[col] = { type: 'set', values: checked };
  } else if (def.type === 'date') {
    const parse = (id: string) => {
      const v = (document.getElementById(id) as HTMLInputElement)?.value;
      const t = v ? new Date(v).getTime() : NaN;
      return isNaN(t) ? null : t;
    };
    const from = parse('ff-cfp-from'), to = parse('ff-cfp-to');
    if (from === null && to === null) delete _colFilters[col];
    else _colFilters[col] = { type: 'date', from, to };
  } else if (def.type === 'sites') {
    // On garde les sites décochés : un site absent de la liste (nouveau JSON) reste accepté
    const excluded = new Set([...document.querySelectorAll('#ff-cfp-body input[type=checkbox]:not(:checked)')].map(cb => (cb as HTMLInputElement).value));
    if (excluded.size === 0) delete _colFilters[col];
    else _colFilters[col] = { type: 'sites', excluded };
  }
  closeColFilterPopover();
  renderPage();
}

function openColFilterPopover(col: string, anchorEl: HTMLElement) {
  if (_cfpOpenCol === col) { closeColFilterPopover(); return; }
  _cfpOpenCol = col;
  const def = COL_FILTER_DEFS[col];
  const f = _colFilters[col];
  let inner = '';
  if (def.type === 'num') {
    const v = (n: any) => (n !== null && n !== undefined) ? n : '';
    inner = `
      <div class="ff-cfp-row"><label class="ff-cfp-lbl">Min</label><input id="ff-cfp-min" class="ff-cfp-input" type="number" step="any" value="${v(f?.min)}" placeholder="—"/></div>
      <div class="ff-cfp-row"><label class="ff-cfp-lbl">Max</label><input id="ff-cfp-max" class="ff-cfp-input" type="number" step="any" value="${v(f?.max)}" placeholder="—"/></div>
      <div class="ff-cfp-row"><label class="ff-cfp-lbl">Exact</label><input id="ff-cfp-exact" class="ff-cfp-input" type="number" step="any" value="${v(f?.exact)}" placeholder="—"/></div>`;
  } else if (def.type === 'set') {
    const active = f?.values ?? new Set(def.options.map((o: any) => o.value));
    inner = def.options.map((o: any) => `
      <label class="ff-cfp-check-lbl">
        <input type="checkbox" value="${esc(o.value)}" ${active.has(o.value) ? 'checked' : ''}/>
        ${esc(o.label)}
      </label>`).join('');
  } else if (def.type === 'sites') {
    const excluded: Set<string> = f?.excluded ?? new Set();
    const options = extraSitesFilterOptions();
    inner = options.length
      ? `<div class="ff-cfp-quick">
          <button type="button" class="ff-link-btn" onclick="setAllColFilterChecks(true)">Tout cocher</button>
          <button type="button" class="ff-link-btn" onclick="setAllColFilterChecks(false)">Tout décocher</button>
        </div>` + options.map(s => `
      <label class="ff-cfp-check-lbl">
        <input type="checkbox" value="${esc(s)}" ${excluded.has(s) ? '' : 'checked'}/>
        ${siteNamePill(s)}
      </label>`).join('')
      : '<p class="ff-no-sites">Aucun site.</p>';
  } else if (def.type === 'date') {
    inner = `
      <div class="ff-cfp-row"><label class="ff-cfp-lbl">Après</label><input id="ff-cfp-from" class="ff-cfp-input" type="datetime-local" value="${toDatetimeLocal(f?.from)}"/></div>
      <div class="ff-cfp-row"><label class="ff-cfp-lbl">Avant</label><input id="ff-cfp-to" class="ff-cfp-input" type="datetime-local" value="${toDatetimeLocal(f?.to)}"/></div>`;
  }
  const popover = document.getElementById('ff-col-filter-popover')!;
  popover.innerHTML = `
    <div class="ff-cfp-title">${esc(def.label)}</div>
    <div id="ff-cfp-body">${inner}</div>
    <div class="ff-cfp-actions">
      ${isColFilterActive(col) ? `<button class="ff-cfp-clear" onclick="clearColFilter('${col}')">Effacer</button>` : ''}
      <button class="ff-cfp-apply" onclick="applyColFilterFromPopover('${col}')">Appliquer</button>
    </div>`;
  const rect = anchorEl.getBoundingClientRect();
  popover.style.top = (rect.bottom + 4) + 'px';
  popover.style.left = rect.left + 'px';
  (popover as any).hidden = false;
  setTimeout(() => {
    const first = popover.querySelector('input') as HTMLInputElement;
    first?.focus();
    if (first?.type === 'number') first.select?.();
    popover.querySelectorAll('.ff-cfp-input').forEach(inp => {
      inp.addEventListener('keydown', (e: Event) => {
        const ke = e as KeyboardEvent;
        if (ke.key === 'Enter') applyColFilterFromPopover(col);
        if (ke.key === 'Escape') closeColFilterPopover();
      });
    });
  }, 0);
}

function setAllColFilterChecks(checked: boolean) {
  document.querySelectorAll('#ff-cfp-body input[type=checkbox]').forEach(cb => { (cb as HTMLInputElement).checked = checked; });
}

function closeColFilterPopover() {
  _cfpOpenCol = null;
  const p = document.getElementById('ff-col-filter-popover');
  if (p) (p as any).hidden = true;
}

function thFilter(col: string, label: string, extraClass = '', sortable = false): string {
  const active = isColFilterActive(col);
  const sorted = sortable && _sort.col === col;
  const labelHtml = sortable
    ? `<button class="ff-th-sort-btn${sorted ? ' ff-th-sort-btn--active' : ''}" onclick="setSort('${col}')" title="Trier">${esc(label)}${sorted ? (_sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}</button>`
    : `<span>${esc(label)}</span>`;
  return `<div class="ff-th${extraClass ? ' ' + extraClass : ''}">
    ${labelHtml}
    <button class="ff-th-filter-btn${active ? ' ff-th-filter-btn--active' : ''}" onclick="event.stopPropagation(); openColFilterPopover('${col}', this)" title="Filtrer">&#9663;</button>
  </div>`;
}

// Re-clic sur la colonne déjà triée = inverse le sens. Défauts : date croissante, résultat et taux décroissants.
function setSort(col: SortCol) {
  if (_sort.col === col) _sort = { col, dir: _sort.dir === 'asc' ? 'desc' : 'asc' };
  else _sort = { col, dir: col === 'date' ? 'asc' : 'desc' };
  renderPage();
}

function compareResults(a: CoveringSetResult, b: CoveringSetResult): number {
  if (_sort.col === 'date') {
    const ta = resultTimeRange(a)?.[0] ?? Infinity;
    const tb = resultTimeRange(b)?.[0] ?? Infinity;
    if (ta !== tb) {
      if (ta === Infinity) return 1; // sans date : toujours en fin de liste
      if (tb === Infinity) return -1;
      return _sort.dir === 'asc' ? ta - tb : tb - ta;
    }
    return b.profit - a.profit;
  }
  if (_sort.col === 'taux') {
    const d = a.rate - b.rate || a.profit - b.profit;
    return _sort.dir === 'asc' ? d : -d;
  }
  return _sort.dir === 'asc' ? a.profit - b.profit : b.profit - a.profit;
}

// ===== TABLE ROW =====

function buildTableRow(r: CoveringSetResult, idx: number): string {
  const { cls: profitCls, text: profitText } = resultProfitDisplay(r);
  const isCash = _betType === 'cash';
  const rc = rateClass(r.rate, isCash);
  const cashStr = r.totalCash > 0 ? `${fmt(r.totalCash)}\u00a0\u20ac` : '\u2013';
  const nb = r.profitNoBoost;
  const noBoostCell = nb === undefined
    ? `<div class="ff-td ff-td-mono ff-td-muted">\u2013</div>`
    : `<div class="ff-td ff-td-mono ${nb >= 0 ? 'pos' : 'neg'}">${nb >= 0 ? '+' : '\u2212'}${fmt(Math.abs(nb))}\u00a0\u20ac</div>`;
  return `
    <button class="ff-row-expand" id="ff-expand-${idx}" onclick="toggleDetail(${idx})" aria-label="Détails"><span class="ff-expand-icon">&#9654;</span></button>
    <div class="ff-td ff-td-muted ff-method-cell">${esc(resultMethodLabel(r))}</div>
    <div class="ff-td ff-td-center">${r.nMatches}</div>
    <div class="ff-td ff-td-mono ff-td-date">${resultDatesHtml(r)}</div>
    <div class="ff-td ff-td-events">${resultEventsHtml(r)}</div>
    <div class="ff-td ff-td-muted ff-td-events">${resultMarketsHtml(r)}</div>
    <div class="ff-td ff-td-sites">${resultExtraSitesHtml(r)}</div>
    <div class="ff-td ff-td-center">${r.bets.length}</div>
    <div class="ff-td ff-td-mono">${esc(cashStr)}</div>
    <div class="ff-td ff-td-mono">${esc(formatOddsRange(resultOddsFor(r, 'principal')))}</div>
    <div class="ff-td ff-td-mono">${esc(formatOddsRange(resultOddsFor(r, 'cover')))}</div>
    <div class="ff-td ff-td-mono ${profitCls}">${profitText}</div>
    ${noBoostCell}
    <div class="ff-td ${rc} ff-td-bold">${fmt(r.rate * 100, 1)}\u00a0%</div>
    <div class="ff-tr-detail" id="ff-detail-${idx}" hidden>${buildDetailContent(r)}</div>`;
}

function toggleDetail(idx: number) {
  const detail = document.getElementById(`ff-detail-${idx}`);
  const btn = document.getElementById(`ff-expand-${idx}`);
  if (!detail) return;
  (detail as any).hidden = !(detail as any).hidden;
  btn?.classList.toggle('ff-expand-open', !(detail as any).hidden);
}

// ===== RESULTS RENDERING =====

function renderResults(results: AllResults) {
  _results = results;
  _visibleCount = 50;
  const el = document.getElementById('ff-results')!;
  (el as any).hidden = false;

  if (!results.length) {
    el.innerHTML = `<p class="ff-empty">Aucune opportunité trouvée.</p>`;
    return;
  }

  el.innerHTML = `
    <div class="ff-search-row">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
      <input id="ff-search" class="ff-search-input" placeholder="Rechercher un match…" oninput="onSearchInput()" />
    </div>
    ${_mcovPillsShown ? `<div id="ff-mcov-pills" class="ff-mcov-pills"></div>` : ''}
    <p id="ff-summary" class="ff-summary"></p>
    <div id="ff-cards"></div>
    <div id="ff-more"></div>`;
  renderPage();
}

function renderPage() {
  const cards = document.getElementById('ff-cards');
  const more = document.getElementById('ff-more');
  if (!cards) return;
  const q = ((document.getElementById('ff-search') as HTMLInputElement)?.value ?? '').trim().toLowerCase();

  renderMissionCoveragePills();
  const mcovPartial = _mcovPillsShown && !(_mcovPills.guaranteed && _mcovPills.conditional);
  const filtered = _results.filter(r => {
    if (!passesMissionCoveragePills(r)) return false;
    if (!passesColFilters(r)) return false;
    if (!q) return true;
    return r.eventKeys.some(ek => {
      // Tournoi, buteurs : le golfeur ou le joueur parié se cherche aussi
      const ev = _data?.[ek];
      return ev && resultEventLabel(ek, ev, r.bets).toLowerCase().includes(q);
    });
  });
  _filteredResults = filtered;

  filtered.sort(compareResults);
  const visible = filtered.slice(0, _visibleCount);

  const summaryEl = document.getElementById('ff-summary');
  if (summaryEl) {
    summaryEl.textContent = q || mcovPartial
      ? `${filtered.length} résultat${filtered.length > 1 ? 's' : ''} — ${Math.min(_visibleCount, filtered.length)} affiché${filtered.length > 1 ? 's' : ''}`
      : `${_results.length} combinaison${_results.length > 1 ? 's' : ''} — ${Math.min(_visibleCount, filtered.length)} affichée${_results.length > 1 ? 's' : ''}`;
  }

  const headers = `
    <div class="ff-th"></div>
    ${thFilter('method', 'Méthode')}
    ${thFilter('matches', 'Matchs', 'ff-th-center')}
    ${thFilter('date', 'Date', '', true)}
    <div class="ff-th">Événement(s)</div>
    <div class="ff-th">Marchés</div>
    ${thFilter('extraSites', 'Autres sites')}
    ${thFilter('paris', 'Paris', 'ff-th-center')}
    ${thFilter('cash', 'Cash engagé')}
    ${thFilter('coteOblig', 'Cotes oblig.', 'ff-th-center')}
    ${thFilter('coteAutres', 'Cotes autres', 'ff-th-center')}
    ${thFilter('result', 'Résultat', '', true)}
    <div class="ff-th" title="Résultat équivalent sans le boost (même cover set)">Sans boost</div>
    ${thFilter('taux', 'Taux', '', true)}`;

  if (!visible.length) {
    const hasFilters = Object.keys(_colFilters).length > 0;
    const msg = hasFilters
      ? `<p class="ff-empty">Aucun résultat. <button class="ff-link-btn" onclick="clearAllColFilters()">Effacer les filtres</button></p>`
      : `<p class="ff-empty">Aucun match correspondant.</p>`;
    cards.innerHTML = `<div class="ff-table-wrap"><div class="ff-table">${headers}</div></div>${msg}`;
    if (more) more.innerHTML = '';
    return;
  }

  cards.innerHTML = `<div class="ff-table-wrap"><div class="ff-table">${headers}${visible.map((r, i) => buildTableRow(r, i)).join('')}</div></div>`;

  if (more) {
    const remaining = filtered.length - _visibleCount;
    more.innerHTML = remaining > 0
      ? `<button class="ff-more-btn" onclick="showMore()">Voir ${Math.min(remaining, 50)} de plus (${remaining} restant${remaining > 1 ? 's' : ''})</button>`
      : '';
  }
}

function showMore() { _visibleCount += 50; renderPage(); }

// ===== PILLS MISSION GARANTIE / MISSION OU REMBOURSÉ =====

function passesMissionCoveragePills(r: CoveringSetResult): boolean {
  if (!_mcovPillsShown || r.missionGuaranteed === undefined) return true;
  return r.missionGuaranteed ? _mcovPills.guaranteed : _mcovPills.conditional;
}

// Une pill par catégorie, avec la plus faible perte (meilleur résultat) de la catégorie, sur
// tous les résultats (sans les filtres de colonnes ni la recherche) : chiffre stable.
function renderMissionCoveragePills() {
  const el = document.getElementById('ff-mcov-pills');
  if (!el) return;
  const best = (g: boolean) => {
    let b: CoveringSetResult | null = null;
    for (const r of _results) if (r.missionGuaranteed === g && (!b || r.profit > b.profit)) b = r;
    return b;
  };
  const pill = (kind: 'guaranteed' | 'conditional', label: string, title: string) => {
    const b = best(kind === 'guaranteed');
    const active = _mcovPills[kind] && !!b;
    const value = b ? resultProfitDisplay(b).text : 'aucun résultat';
    return `<button type="button" class="ff-mcov-pill${active ? ' ff-mcov-pill--active' : ''}" aria-pressed="${active}"
      ${b ? '' : 'disabled'} title="${esc(title)}" onclick="toggleMissionCoveragePill('${kind}')">
      ${esc(label)}<span class="ff-mcov-pill-loss">${esc(value)}</span></button>`;
  };
  el.innerHTML = pill('guaranteed', 'Mission garantie', 'Validée quel que soit le résultat. Plus faible perte de la catégorie ; cliquer pour afficher ou masquer.')
    + pill('conditional', 'Mission ou remboursé', 'Validée selon le résultat, sinon remboursé (0 €). Plus faible perte de la catégorie ; cliquer pour afficher ou masquer.');
}

// Désactiver la dernière pill active réactive l'autre.
function toggleMissionCoveragePill(kind: 'guaranteed' | 'conditional') {
  const other = kind === 'guaranteed' ? 'conditional' : 'guaranteed';
  // L'autre catégorie est vide : on ne masquerait que la seule qui a des résultats.
  if (_mcovPills[kind] && !_results.some(r => r.missionGuaranteed === (other === 'guaranteed'))) return;
  _mcovPills[kind] = !_mcovPills[kind];
  if (!_mcovPills[kind] && !_mcovPills[other]) _mcovPills[other] = true;
  _visibleCount = 50;
  renderPage();
}

// ===== UI STATE =====

function setBetType(t: 'fb' | 'cash') {
  _betType = t;
  document.querySelectorAll('.ff-bettype-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', (b as HTMLElement).dataset.bettype === t)
  );
  const objField = document.getElementById('ff-objective-field');
  if (objField) (objField as any).hidden = t !== 'cash';
  const boostField = document.getElementById('ff-boost-field');
  if (boostField) (boostField as any).hidden = t !== 'cash';
  updateAmountLabel();
  if (_data) updateSiteSelect(collectSites(_data));
  resetResults();
  savePrefs();
}

function setObjective(obj: 'gagner' | 'miser' | 'perdre') {
  _simpleCashObjective = obj;
  document.querySelectorAll('.ff-objective-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', (b as HTMLElement).dataset.objective === obj)
  );
  resetResults();
  savePrefs();
}

function updateAmountLabel() {
  const lbl = document.getElementById('ff-amount-label');
  if (!lbl) return;
  const labels: Record<string, Record<string, string>> = {
    fb: {
      mise_totale: 'Montant Freebet',
      mise_min_par_pari: 'Mise min. / pari FB',
      profit_net_min: 'Profit net min.',
      profit_brut: 'Profit brut min.',
    },
    cash: {
      mise_totale: 'Mise totale',
      mise_min_par_pari: 'Mise min. par pari',
      profit_net_min: 'Profit net min.',
      profit_brut: 'Profit brut min.',
    },
  };
  lbl.textContent = labels[_betType]?.[_simpleAmountMode] ?? 'Montant';
}

function setAmountMode(mode: 'mise_totale' | 'mise_min_par_pari' | 'profit_net_min' | 'profit_brut') {
  _simpleAmountMode = mode;
  document.querySelectorAll('.ff-amountmode-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', (b as HTMLElement).dataset.mode === mode)
  );
  updateAmountLabel();
  resetResults();
  savePrefs();
}

// Montant vide, nul ou négatif : signalé (champ en rouge, calcul bloqué en mode simple)
// au lieu d'être remplacé par 10 € ; le dernier montant valide est conservé.
function markAmountError(on: boolean) {
  document.getElementById('ff-amount-wrap')?.classList.toggle('numinput--error', on);
  document.getElementById('ff-amount-label')?.classList.toggle('ff-sublabel--error', on);
}

function onAmountInput(val: string) {
  const v = parseFloat(val);
  const ok = v > 0;
  markAmountError(!ok);
  if (ok) _simpleAmount = v;
  resetResults();
  savePrefs();
}

function stepAmount(delta: number) {
  const input = document.getElementById('ff-amount-input') as HTMLInputElement;
  if (!input) return;
  const min = parseFloat(input.min) || 0.5;
  input.value = String(Math.max(min, (parseFloat(input.value) || 0) + delta));
  _simpleAmount = parseFloat(input.value);
  markAmountError(false);
  resetResults();
  savePrefs();
}

function setMinOddsFilter(val: string) {
  _simpleCoteMin = parseFloat(val) || 0;
  resetResults();
  savePrefs();
}

function setMinOddsPerSelection(val: string) {
  _simpleCoteMinSel = parseFloat(val) || 0;
  resetResults();
  savePrefs();
}

function setBoostPct(val: string) {
  _simpleBoostPct = Math.max(0, parseFloat(val) || 0);
  resetResults();
  savePrefs();
}

function toggleNLegs(n: number) {
  if (_allowedNLegs.has(n)) _allowedNLegs.delete(n);
  else _allowedNLegs.add(n);
  document.querySelectorAll('.ff-nlegs-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', _allowedNLegs.has(+(b as HTMLElement).dataset.n!))
  );
  if (_allowedNLegs.size > 0)
    document.getElementById('ff-nlegs-field')?.classList.remove('ff-field--error');
  updateMethodAvailability();
  resetResults();
  savePrefs();
}

function updateMethodAvailability() {
  const onlyOne = _allowedNLegs.size === 1 && _allowedNLegs.has(1);
  if (onlyOne && !_savedMethods) {
    _savedMethods = { seq: _allowSeq, simult: _allowSimult, sym: _allowSym, asymLight: _allowAsymLight, asym: _allowAsym };
    _allowSeq = false;
    _allowSimult = true;
    _allowSym = true;
    _allowAsymLight = false;
    _allowAsym = false;
  } else if (!onlyOne && _savedMethods) {
    _allowSeq = _savedMethods.seq;
    _allowSimult = _savedMethods.simult;
    _allowSym = _savedMethods.sym;
    _allowAsymLight = _savedMethods.asymLight;
    _allowAsym = _savedMethods.asym;
    _savedMethods = null;
  }
  const mapping: Array<[string, boolean]> = [
    ['ff-cb-seq', _allowSeq],
    ['ff-cb-simult', _allowSimult],
    ['ff-cb-sym', _allowSym],
    ['ff-cb-asym-light', _allowAsymLight],
    ['ff-cb-asym', _allowAsym],
  ];
  for (const [id, checked] of mapping) {
    const cb = document.getElementById(id) as HTMLInputElement | null;
    if (!cb) continue;
    cb.disabled = onlyOne;
    cb.checked = checked;
    const label = cb.closest('.ff-toggle-label') as HTMLElement | null;
    if (label) label.classList.toggle('ff-toggle-label--disabled', onlyOne);
  }
}

function setMethodToggle(method: string, val: boolean) {
  switch (method) {
    case 'seq': _allowSeq = val; break;
    case 'simult': _allowSimult = val; break;
    case 'uni': _allowUni = val; break;
    case 'multi': _allowMulti = val; break;
    case 'sym': _allowSym = val; break;
    case 'asym-light': _allowAsymLight = val; break;
    case 'asym': _allowAsym = val; break;
  }
  resetResults();
  savePrefs();
}

// Mission garantie / Mission ou remboursé : décocher la dernière case coche l'autre.
function setMissionCoverageToggle(kind: 'guaranteed' | 'conditional', val: boolean) {
  if (kind === 'guaranteed') _allowMissionGuaranteed = val;
  else _allowMissionConditional = val;
  if (!_allowMissionGuaranteed && !_allowMissionConditional) {
    if (kind === 'guaranteed') _allowMissionConditional = true;
    else _allowMissionGuaranteed = true;
  }
  resetResults(); // met aussi les cases à jour (updateMissionCoverageAvailability)
  savePrefs();
}

// Paire grisée et les deux cases cochées hors Cash Gagner / Perdre ; sinon le choix sauvegardé.
function updateMissionCoverageAvailability() {
  const on = missionCoverageAvailable();
  const mapping: Array<[string, boolean]> = [
    ['ff-cb-mission-guaranteed', on ? _allowMissionGuaranteed : true],
    ['ff-cb-mission-conditional', on ? _allowMissionConditional : true],
  ];
  for (const [id, checked] of mapping) {
    const cb = document.getElementById(id) as HTMLInputElement | null;
    if (!cb) continue;
    cb.disabled = !on;
    cb.checked = checked;
    cb.closest('.ff-toggle-label')?.classList.toggle('ff-toggle-label--disabled', !on);
  }
  updateMaxMissionIssuesAvailability();
}

function setAdvancedMode(val: boolean) {
  _advancedMode = val;
  const simple = document.getElementById('ff-simple-mode');
  const advanced = document.getElementById('ff-advanced-mode');
  if (simple) (simple as any).hidden = val;
  if (advanced) (advanced as any).hidden = !val;
  if (val && _data) renderAdvancedSites(collectSites(_data));
  resetResults();
  savePrefs();
}

// ===== ADVANCED MODE UI =====

function ensureAdvSite(site: string) {
  if (!_advSites[site]) {
    _advSites[site] = { freebetAmount: 0, freebetPriority: 3, missions: [] };
  }
}

function setAdvFbAmount(site: string, val: string) {
  ensureAdvSite(site);
  _advSites[site].freebetAmount = parseFloat(val) || 0;
  resetResults(); savePrefs();
}

function setAdvFbPriority(site: string, prio: 1 | 2 | 3) {
  ensureAdvSite(site);
  _advSites[site].freebetPriority = prio;
  const wrap = document.getElementById(`ff-adv-prio-${site}`);
  wrap?.querySelectorAll('.ff-adv-prio-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', +(b as HTMLElement).dataset.prio! === prio)
  );
  resetResults(); savePrefs();
}

function addAdvMission(site: string) {
  ensureAdvSite(site);
  const id = `m_${site}_${Date.now()}`;
  const existingNums = _advSites[site].missions.map(m => m.number).filter(n => typeof n === 'number');
  const number = existingNums.length ? Math.max(...existingNums) + 1 : 1;
  const mission: Mission = {
    id,
    number,
    importance: 'obligatoire',
    montantMode: 'mise_min',
    montant: 10,
    objectif: 'miser',
    coteMin: 0,
    coteMinParSelection: 0,
    nbCombinesMin: 1,
  };
  _advSites[site].missions.push(mission);
  rerenderAdvancedSites();
  resetResults(); savePrefs();
}

function removeAdvMission(site: string, missionId: string) {
  ensureAdvSite(site);
  _advSites[site].missions = _advSites[site].missions.filter(m => m.id !== missionId);
  rerenderAdvancedSites();
  resetResults(); savePrefs();
}

function setAdvMissionField(site: string, missionId: string, field: string, val: any) {
  ensureAdvSite(site);
  const m = _advSites[site].missions.find(m => m.id === missionId);
  if (!m) return;
  (m as any)[field] = val;
  resetResults(); savePrefs();
}

// Réaffiche le panneau avancé pour les sites du JSON chargé (pas ceux d'un ancien JSON).
function rerenderAdvancedSites() {
  renderAdvancedSites(_data ? collectSites(_data) : []);
}

function renderAdvancedSites(sites: string[]) {
  const wrap = document.getElementById('ff-advanced-sites-wrap');
  if (!wrap) return;

  // Ensure all sites have a default config
  for (const s of sites) ensureAdvSite(s);

  // Migration : attribue un numéro stable aux missions importées sans number
  for (const cfg of Object.values(_advSites)) {
    let maxN = Math.max(0, ...cfg.missions.map(m => m.number || 0));
    for (const m of cfg.missions) if (!m.number) m.number = ++maxN;
  }

  const isFb = _betType === 'fb';

  wrap.innerHTML = sites.map(site => {
    const cfg = _advSites[site];
    const prioHtml = isFb && siteHasFb(site) ? `
      <div class="ff-adv-row">
        <span class="ff-sublabel">Priorité freebets</span>
        <div class="ff-legs-toggle ff-legs-toggle--sm" id="ff-adv-prio-${esc(site)}">
          ${[1, 2, 3].map(p => `
            <button class="ff-adv-prio-btn ff-btn ff-btn--sm${cfg.freebetPriority === p ? ' ff-btn--active' : ''}"
              data-prio="${p}"
              onclick="setAdvFbPriority(${jsArg(site)}, ${p})">${p === 1 ? '1 – Tout' : p === 2 ? '2 – Compl.' : '3 – Non'}</button>
          `).join('')}
        </div>
      </div>
      <div class="ff-adv-row">
        <label class="ff-sublabel" for="ff-adv-fb-${esc(site)}">Freebet disponible</label>
        <div class="numinput numinput--sm">
          <input type="number" id="ff-adv-fb-${esc(site)}" value="${cfg.freebetAmount}" min="0" step="5"
            onclick="this.select()"
            oninput="setAdvFbAmount(${jsArg(site)}, this.value)" />
          <span class="unit">€</span>
        </div>
      </div>` : '';

    const missionsHtml = cfg.missions.map(m => `
      <div class="ff-adv-mission" id="ff-adv-mission-${m.id}">
        <div class="ff-adv-mission-header">
          <span class="ff-sublabel">Mission ${esc(site)} #${m.number}</span>
          <button class="ff-adv-mission-del" onclick="removeAdvMission(${jsArg(site)}, ${jsArg(m.id)})" title="Supprimer">✕</button>
        </div>
        <div class="ff-adv-mission-fields">
          <div class="ff-adv-row">
            <span class="ff-sublabel">Importance</span>
            <div class="ff-legs-toggle ff-legs-toggle--sm">
              <button class="ff-btn ff-btn--sm${m.importance === 'obligatoire' ? ' ff-btn--active' : ''}"
                onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'importance','obligatoire'); rerenderAdvancedSites()">Obligatoire</button>
              <button class="ff-btn ff-btn--sm${m.importance === 'optionnelle' ? ' ff-btn--active' : ''}"
                onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'importance','optionnelle'); rerenderAdvancedSites()">Optionnelle</button>
            </div>
          </div>
          <div class="ff-adv-row">
            <span class="ff-sublabel">Mode montant</span>
            <div class="ff-legs-toggle ff-legs-toggle--sm">
              ${(['mise_min', 'mise_totale', 'profit_net_min', 'profit_brut'] as const).map(mode => `
                <button class="ff-btn ff-btn--sm${m.montantMode === mode ? ' ff-btn--active' : ''}"
                  ${mode === 'mise_totale' ? 'title="Mise totale sur ce site, en un ou plusieurs paris (ex. promo bet365 : 10 € en paris perso)"' : mode === 'mise_min' ? 'title="Mise minimale de chaque pari de ce site"' : ''}
                  onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'montantMode','${mode}'); rerenderAdvancedSites()">
                  ${mode === 'mise_min' ? 'Mise min.' : mode === 'mise_totale' ? 'Mise totale' : mode === 'profit_net_min' ? 'Profit net' : 'Profit brut'}
                </button>`).join('')}
            </div>
          </div>
          <div class="ff-adv-row">
            <span class="ff-sublabel">Objectif</span>
            <div class="ff-legs-toggle ff-legs-toggle--sm">
              ${(['gagner', 'miser', 'perdre'] as const).map(obj => `
                <button class="ff-btn ff-btn--sm${m.objectif === obj ? ' ff-btn--active' : ''}"
                  onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'objectif','${obj}'); rerenderAdvancedSites()">
                  ${obj.charAt(0).toUpperCase() + obj.slice(1)}
                </button>`).join('')}
            </div>
          </div>
          <div class="ff-adv-row">
            <label class="ff-sublabel">Montant</label>
            <div class="numinput numinput--sm">
              <input type="number" value="${m.montant}" min="0" step="1" onclick="this.select()"
                oninput="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'montant',parseFloat(this.value)||0)" />
              <span class="unit">€</span>
            </div>
          </div>
          <div class="ff-adv-row">
            <label class="ff-sublabel">Cote min.</label>
            <div class="numinput numinput--sm">
              <input type="number" value="${m.coteMin || ''}" min="1" step="0.05" placeholder="—" onclick="this.select()"
                oninput="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'coteMin',parseFloat(this.value)||0)" />
            </div>
          </div>
          <div class="ff-adv-row">
            <label class="ff-sublabel">Cote min. / sél.</label>
            <div class="numinput numinput--sm">
              <input type="number" value="${m.coteMinParSelection || ''}" min="1" step="0.05" placeholder="—" onclick="this.select()"
                oninput="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'coteMinParSelection',parseFloat(this.value)||0)" />
            </div>
          </div>
          <div class="ff-adv-row">
            <span class="ff-sublabel" title="Paris perso uniquement : seuls comptent les paris sur des marchés combinés d'un même match (« BTTS & Total buts », « 1X2 & BTTS »… : paris personnalisés bet365 extraits par Betxtractor ≥ 7.4.50).">Paris</span>
            <div class="ff-legs-toggle ff-legs-toggle--sm">
              <button class="ff-btn ff-btn--sm${!m.parisPerso ? ' ff-btn--active' : ''}"
                onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'parisPerso',false); rerenderAdvancedSites()">Tous</button>
              <button class="ff-btn ff-btn--sm${m.parisPerso ? ' ff-btn--active' : ''}"
                onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'parisPerso',true); rerenderAdvancedSites()">Paris perso</button>
            </div>
          </div>
          <div class="ff-adv-row">
            <label class="ff-sublabel" title="Nombre minimum de sélections (matchs) dans un pari placé sur ce site pour qu'il compte pour la mission. 1 = simples acceptés.">Sélections min. par pari</label>
            <div class="ff-legs-toggle ff-legs-toggle--sm">
              ${[1,2,3,4,5].map(nb => `
                <button class="ff-btn ff-btn--sm${m.nbCombinesMin === nb ? ' ff-btn--active' : ''}"
                  onclick="setAdvMissionField(${jsArg(site)},${jsArg(m.id)},'nbCombinesMin',${nb}); rerenderAdvancedSites()">${nb}</button>
              `).join('')}
            </div>
          </div>
        </div>
      </div>`).join('');

    return `
      <div class="ff-adv-site card">
        <div class="ff-adv-site-header">
          <span class="ff-label">${esc(site)}</span>
        </div>
        ${prioHtml}
        ${missionsHtml}
        <button class="ff-adv-add-mission" onclick="addAdvMission(${jsArg(site)})">+ Mission</button>
      </div>`;
  }).join('');
}

// Expose _advSites for inline onclick references
(window as any)._advSites = _advSites;

function setSite(site: string) {
  _simpleSite = site;
  _preferredSimpleSite = site;
  document.querySelectorAll('.ff-site-btn').forEach(b =>
    b.classList.toggle('ff-btn--active', (b as HTMLElement).dataset.site === site)
  );
  resetResults();
  savePrefs();
}


function resetResults() {
  _results = [];
  (document.getElementById('ff-results') as any).hidden = true;
  // Appelé à chaque changement de paramètre : type de mise, objectif, missions du mode avancé…
  updateMissionCoverageAvailability();
}

// ===== WORKER =====

function cancelCalc() {
  // Le calcul est synchrone dans le worker : il ne lirait un message d'annulation
  // qu'une fois fini. On arrête donc les workers directement.
  for (const w of _workers) w.terminate();
  _workers = [];
  const btn = document.getElementById('ff-calc-btn') as HTMLButtonElement;
  const overlay = document.getElementById('ff-calc-overlay')!;
  if (btn) btn.disabled = false;
  (overlay as any).hidden = true;
}

function showCalcError(message: string) {
  const el = document.getElementById('ff-calc-error');
  if (!el) return;
  el.textContent = message;
  (el as any).hidden = false;
}

function showCalcNote(message: string) {
  const el = document.getElementById('ff-calc-note');
  if (!el) return;
  el.textContent = message;
  (el as any).hidden = !message;
}

async function tryRender() {
  if (!_data) return;
  if (_allowedNLegs.size === 0) {
    document.getElementById('ff-nlegs-field')?.classList.add('ff-field--error');
    return;
  }
  document.getElementById('ff-nlegs-field')?.classList.remove('ff-field--error');

  const calcError = document.getElementById('ff-calc-error');
  if (calcError) (calcError as any).hidden = true;
  showCalcNote('');

  // Read current amount. Invalide : bloque en mode simple (en mode avancé, les montants
  // viennent des freebets et des missions).
  const amountInput = parseFloat((document.getElementById('ff-amount-input') as HTMLInputElement)?.value);
  if (amountInput > 0) _simpleAmount = amountInput;
  else if (!_advancedMode) {
    markAmountError(true);
    showCalcError('Montant invalide : saisissez un montant supérieur à 0.');
    return;
  }

  const notes: string[] = [];
  if (_advancedMode) {
    const { error, note } = deriveAdvancedParams(buildEngineOpts().sites);
    if (error) { showCalcError(error); return; }
    if (note) notes.push(note);
  }
  // Séquentiel : les matchs sans date (ordre et écart inconnus) en sont écartés.
  if (_allowSeq && _data && [..._allowedNLegs].some(n => n >= 2)) {
    const undated = Object.values(_data).filter((ev: any) => !ev?.dateTime).length;
    if (undated) notes.push(`${undated} match${undated > 1 ? 's' : ''} sans date écarté${undated > 1 ? 's' : ''} du séquentiel.`);
  }
  // Mission garantie seule en Gagner : chaque pari gagnant doit la remplir, donc tous les paris
  // sur le site de la mission (uni-site), et une seule mission Gagner (un seul pari gagne).
  const mcovOn = missionCoverageAvailable();
  if (mcovOn && _allowMissionGuaranteed && !_allowMissionConditional) {
    const gagnerSites = Object.entries(buildEngineOpts().sites)
      .filter(([, c]) => c.missions.some(m => m.importance === 'obligatoire' && m.objectif === 'gagner')).length;
    if (gagnerSites > 1) notes.push('Mission garantie : impossible avec des missions « Gagner » sur plusieurs sites (un seul pari gagne).');
    else if (gagnerSites === 1 && !_allowUni) notes.push('Mission garantie en « Gagner » : uniquement en uni-site (tous les paris sur le site de la mission).');
  }
  showCalcNote(notes.join(' '));
  _mcovPillsShown = mcovOn && _allowMissionGuaranteed && _allowMissionConditional;
  _mcovPills = { guaranteed: true, conditional: true };

  _results = [];
  _colFilters = {};
  // Freebet : meilleur taux de conversion global d'abord (avec la priorité 2, le profit en €
  // ne suit plus le taux) ; Cash : meilleur résultat d'abord.
  _sort = { col: _betType === 'fb' ? 'taux' : 'result', dir: 'desc' };

  const btn = document.getElementById('ff-calc-btn') as HTMLButtonElement;
  const overlay = document.getElementById('ff-calc-overlay')!;
  const overlayLabel = document.getElementById('ff-calc-overlay-label')!;
  const overlayDetail = document.getElementById('ff-calc-overlay-detail')!;
  const overlayCount = document.getElementById('ff-calc-overlay-count')!;
  const overlayBar = document.getElementById('ff-calc-overlay-bar')!;

  btn.disabled = true;
  (overlay as any).hidden = false;
  (overlayBar as HTMLElement).style.width = '0%';
  overlayLabel.textContent = 'Démarrage…';
  overlayDetail.textContent = '';
  overlayCount.textContent = '';

  for (const w of _workers) w.terminate();
  _workers = [];

  const opts = buildEngineOpts();

  const hw = (navigator as any).hardwareConcurrency || 4;
  const poolSize = Math.max(1, Math.min(hw, 8));

  const progressPerWorker: Array<{ done: number; total: number; detail: string }> =
    Array.from({ length: poolSize }, () => ({ done: 0, total: 0, detail: '' }));
  const aggregatedResults: any[][] = Array.from({ length: poolSize }, () => []);
  let finished = 0;

  for (let i = 0; i < poolSize; i++) {
    const w = new EngineWorker();
    _workers.push(w);

    w.onmessage = (e: MessageEvent<WorkerOutMessage>) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        progressPerWorker[i] = { done: msg.done ?? 0, total: msg.total ?? 0, detail: msg.detail ?? '' };
        const totalDone = progressPerWorker.reduce((s, p) => s + p.done, 0);
        const totalAll = progressPerWorker.reduce((s, p) => s + p.total, 0);
        overlayLabel.textContent = msg.label;
        overlayDetail.textContent = msg.detail ?? '';
        overlayCount.textContent = totalAll > 0
          ? `${totalDone.toLocaleString('fr-FR')} / ${totalAll.toLocaleString('fr-FR')} combinaisons`
          : '';
        const pct = totalAll > 0 ? Math.round(5 + (totalDone / totalAll) * 88) : 5;
        (overlayBar as HTMLElement).style.width = `${pct}%`;
      } else if (msg.type === 'result') {
        aggregatedResults[i] = msg.results;
        finished++;
        if (finished === poolSize) {
          _results = aggregatedResults.flat().sort((a, b) => b.profit - a.profit);
          (overlayBar as HTMLElement).style.width = '100%';
          overlayLabel.textContent = 'Terminé';
          setTimeout(() => {
            (overlay as any).hidden = true;
            btn.disabled = false;
            for (const ww of _workers) ww.terminate();
            _workers = [];
            renderResults(_results);
          }, 150);
        }
      }
    };

    w.onerror = (e: ErrorEvent) => {
      console.error('Worker de calcul :', e);
      (overlay as any).hidden = true;
      btn.disabled = false;
      for (const ww of _workers) ww.terminate();
      _workers = [];
      showCalcError(`Erreur pendant le calcul${e.message ? ` : ${e.message}` : ''}. Aucun résultat n'a été produit.`);
    };

    w.postMessage({ type: 'compute', payload: { data: _data, opts, shard: { index: i, count: poolSize } } });
  }
}

// ===== JSON / DATA =====

// ===== BETXTRACTOR-3000 =====

/**
 * Fichier de l'interface Betxtractor-3000 (« Télécharger / Copier le JSON ») : extractions brutes
 * (pour l'extension) + leur version au format du Tableau, la seule utilisée ici.
 */
function unwrapBetx3000(parsed: any): any {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.format !== 'betx3000-export') return parsed;
  if (!parsed.tableau || typeof parsed.tableau !== 'object') {
    throw new Error('Fichier Betxtractor-3000 sans cotes au format du Tableau'
      + (parsed.conversionError ? ` (${parsed.conversionError})` : '') + ' : importez-le dans l\'extension puis « Ouvrir avec… ».');
  }
  return parsed.tableau;
}

const BETX3000_ORIGINS = ['https://betxtractor-3000.calleau.org', 'https://uat.betxtractor-3000.calleau.org'];
const isBetx3000Origin = (origin: string) =>
  BETX3000_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
const BETX3000_WAIT_MS = 3 * 60 * 1000;

/**
 * Page ouverte par le bouton « Ouvrir dans le Magotculteur » de Betxtractor-3000 (?source=betx3000) :
 * annonce à la page d'origine qu'elle est prête (toutes les secondes, tant que rien n'est reçu),
 * puis reçoit les cotes par postMessage (origine vérifiée), sans passer par le presse-papier.
 */
function receiveFromBetx3000() {
  const params = new URLSearchParams(location.search);
  if (params.get('source') !== 'betx3000') return;
  const info = document.getElementById('ff-json-info')!;
  const setInfo = (text: string, isError = false) => {
    info.textContent = text;
    info.classList.toggle('ff-json-info--error', isError);
    (info as any).hidden = false;
  };
  const opener = window.opener;
  if (!opener) {
    setInfo('Page ouverte depuis Betxtractor-3000, mais sa fenêtre n\'est plus là : relancez « Ouvrir dans le Magotculteur ».', true);
    return;
  }
  setInfo('Réception des cotes de Betxtractor-3000…');

  const ping = () => { try { opener.postMessage({ type: 'magotculteur:ready' }, '*'); } catch {} };
  const interval = setInterval(ping, 1000);
  const timeout = setTimeout(() => finish('Aucune cote reçue de Betxtractor-3000 : relancez « Ouvrir dans le Magotculteur ».', true), BETX3000_WAIT_MS);
  function finish(text: string, isError = false) {
    clearInterval(interval);
    clearTimeout(timeout);
    window.removeEventListener('message', onMessage);
    // Rechargement de la page : pas de nouvelle attente
    params.delete('source');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
    setInfo(text, isError);
  }
  function onMessage(e: MessageEvent) {
    if (e.source !== opener || !isBetx3000Origin(e.origin)) return;
    const d = e.data;
    if (d?.type === 'betx3000:tableau' && d.tableau && typeof d.tableau === 'object') {
      (document.getElementById('ff-json') as HTMLTextAreaElement).value = JSON.stringify(d.tableau);
      onJsonChange();
      const n = Object.keys(d.tableau).length;
      const sites = Array.isArray(d.stats?.sites) && d.stats.sites.length ? ` — ${d.stats.sites.join(', ')}` : '';
      finish(`Cotes reçues de Betxtractor-3000 : ${n} match(s)${sites}.`);
    } else if (d?.type === 'betx3000:error') {
      finish(`Betxtractor-3000 : ${d.error || 'conversion impossible'}`, true);
    }
  }
  window.addEventListener('message', onMessage);
  ping();
}

function onJsonChange() {
  const raw = (document.getElementById('ff-json') as HTMLTextAreaElement)?.value.trim();
  const errEl = document.getElementById('ff-json-error')!;
  resetResults();
  if (!raw) {
    _data = null;
    (errEl as any).hidden = true;
    updateSiteSelect([]);
  } else {
    try {
      _data = unwrapBetx3000(JSON.parse(raw));
      (errEl as any).hidden = true;
      const sites = collectSites(_data);
      updateSiteSelect(sites);
    } catch (e: any) {
      _data = null;
      errEl.textContent = (e instanceof SyntaxError ? 'JSON invalide : ' : '') + e.message;
      (errEl as any).hidden = false;
      updateSiteSelect([]);
    }
  }
  // Mode avancé : les missions prises en compte sont celles des sites du nouveau JSON.
  updateMissionCoverageAvailability();
  updateMinStakesStatus();
  (document.getElementById('ff-calc-btn') as HTMLButtonElement).disabled = !_data;
}

function updateSiteSelect(sites: string[]) {
  const wrap = document.getElementById('ff-site-select-wrap')!;
  if (!wrap) return;
  if (!sites.length) {
    wrap.innerHTML = '<p class="ff-no-sites">Chargez un JSON pour voir les sites.</p>';
    _simpleSite = '';
    return;
  }
  // In freebet mode, only show sites that support freebets as principal site
  const visibleSites = _betType === 'fb' ? sites.filter(s => siteHasFb(s)) : sites;
  const pool = visibleSites.length > 0 ? visibleSites : sites;
  if (pool.includes(_preferredSimpleSite)) _simpleSite = _preferredSimpleSite;
  else if (!pool.includes(_simpleSite)) _simpleSite = pool[0] ?? '';
  // Couleurs du site (v7.26.1) : classe ff-site-btn--<site> (« PIWIx » → piwix), comme les pastilles de Betxtractor-3000
  wrap.innerHTML = pool.map(s => `
    <button class="ff-site-btn ff-site-btn--${esc(s.toLowerCase().replace(/[^a-z0-9]/g, ''))} ff-btn${s === _simpleSite ? ' ff-btn--active' : ''}"
      data-site="${esc(s)}" onclick="setSite(${jsArg(s)})">${esc(s)}</button>`).join('');

  // Refresh advanced mode panel if active
  if (_advancedMode) renderAdvancedSites(sites);
}

async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    const el = document.getElementById('ff-json') as HTMLTextAreaElement;
    el.value = text;
    onJsonChange();
  } catch {}
}

function onSearchInput() { renderPage(); }

// ===== WINDOW EXPORTS =====

declare global { interface Window { [key: string]: any; } }

window.tryRender = tryRender;
window.cancelCalc = cancelCalc;
window.onJsonChange = onJsonChange;
window.onSearchInput = onSearchInput;
window.pasteFromClipboard = pasteFromClipboard;
window.setBetType = setBetType;
window.setObjective = setObjective;
window.setAmountMode = setAmountMode;
window.setMinOddsFilter = setMinOddsFilter;
window.setMinOddsPerSelection = setMinOddsPerSelection;
window.setBoostPct = setBoostPct;
window.toggleNLegs = toggleNLegs;
window.setMethodToggle = setMethodToggle;
window.setMissionCoverageToggle = setMissionCoverageToggle;
window.toggleMissionCoveragePill = toggleMissionCoveragePill;
window.openSeqTiming = openSeqTiming;
window.closeSeqTiming = closeSeqTiming;
window.setSeqSportField = setSeqSportField;
window.setSeqMargin = setSeqMargin;
window.addSeqSport = addSeqSport;
window.removeSeqSport = removeSeqSport;
window.resetSeqTiming = resetSeqTiming;
window.setMaxMissionIssues = setMaxMissionIssues;
window.setMinStakesEnabled = setMinStakesEnabled;
window.setMinStake = setMinStake;
window.resetMinStakes = resetMinStakes;
window.openMinStakes = openMinStakes;
window.closeMinStakes = closeMinStakes;
window.setAdvancedMode = setAdvancedMode;
window.setSite = setSite;
window.stepAmount = stepAmount;
window.onAmountInput = onAmountInput;
window.renderAdvancedSites = renderAdvancedSites;
window.rerenderAdvancedSites = rerenderAdvancedSites;
window.setAdvFbAmount = setAdvFbAmount;
window.setAdvFbPriority = setAdvFbPriority;
window.addAdvMission = addAdvMission;
window.removeAdvMission = removeAdvMission;
window.setAdvMissionField = setAdvMissionField;
window.toggleDetail = toggleDetail;
window.showMore = showMore;
window.openColFilterPopover = openColFilterPopover;
window.closeColFilterPopover = closeColFilterPopover;
window.clearColFilter = clearColFilter;
window.clearAllColFilters = clearAllColFilters;
window.setAllColFilterChecks = setAllColFilterChecks;
window.setSort = setSort;
window.applyColFilterFromPopover = applyColFilterFromPopover;

// ===== DEBUG =====

let _debugMode = false;

function toggleDebug() {
  _debugMode = !_debugMode;
  const btn = document.getElementById('ff-debug-btn')!;
  const iconOff = document.getElementById('ff-debug-icon-off')!;
  const iconOn = document.getElementById('ff-debug-icon-on')!;
  const dlBtn = document.getElementById('ff-debug-dl-btn')!;
  const stateBtn = document.getElementById('ff-debug-state-btn')!;
  btn.classList.toggle('ff-debug-btn--active', _debugMode);
  (iconOff as any).hidden = _debugMode;
  (iconOn as any).hidden = !_debugMode;
  (dlBtn as any).hidden = !_debugMode;
  (stateBtn as any).hidden = !_debugMode;
}

function downloadDebugJson() {
  const opts = buildEngineOpts();
  const payload = {
    _meta: {
      timestamp: new Date().toISOString(),
      version: (window as any).CURRENT_VERSION ?? 'dev',
    },
    ui: {
      betType: _betType,
      advancedMode: _advancedMode,
      simpleSite: _simpleSite,
      simpleAmountMode: _simpleAmountMode,
      simpleAmount: _simpleAmount,
      simpleCashObjective: _simpleCashObjective,
      simpleCoteMin: _simpleCoteMin,
      simpleCoteMinSel: _simpleCoteMinSel,
      simpleBoostPct: _simpleBoostPct,
      allowedNLegs: [..._allowedNLegs],
      allowSeq: _allowSeq,
      allowSimult: _allowSimult,
      allowUni: _allowUni,
      allowMulti: _allowMulti,
      allowSym: _allowSym,
      allowAsymLight: _allowAsymLight,
      allowAsym: _allowAsym,
      allowMissionGuaranteed: _allowMissionGuaranteed,
      allowMissionConditional: _allowMissionConditional,
      maxMissionIssues: _maxMissionIssues,
      minStakesOn: _minStakesOn,
      minStakesCustom: _minStakesCustom,
      advSites: _advSites,
    },
    engineOpts: opts,
    data: _data,
    coverageRules: _coverageRules,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `magotculteur-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadDebugStateJson() {
  const opts = buildEngineOpts();
  const payload = {
    _meta: {
      timestamp: new Date().toISOString(),
      version: (window as any).CURRENT_VERSION ?? 'dev',
    },
    ui: {
      betType: _betType,
      advancedMode: _advancedMode,
      simpleSite: _simpleSite,
      simpleAmountMode: _simpleAmountMode,
      simpleAmount: _simpleAmount,
      simpleCashObjective: _simpleCashObjective,
      simpleCoteMin: _simpleCoteMin,
      simpleCoteMinSel: _simpleCoteMinSel,
      simpleBoostPct: _simpleBoostPct,
      allowedNLegs: [..._allowedNLegs],
      allowSeq: _allowSeq,
      allowSimult: _allowSimult,
      allowUni: _allowUni,
      allowMulti: _allowMulti,
      allowSym: _allowSym,
      allowAsymLight: _allowAsymLight,
      allowAsym: _allowAsym,
      allowMissionGuaranteed: _allowMissionGuaranteed,
      allowMissionConditional: _allowMissionConditional,
      maxMissionIssues: _maxMissionIssues,
      minStakesOn: _minStakesOn,
      minStakesCustom: _minStakesCustom,
      advSites: _advSites,
    },
    engineOpts: opts,
    data: _data,
    coverageRules: _coverageRules,
    results: _filteredResults.slice(0, 10),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `magotculteur-state-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

window.toggleDebug = toggleDebug;
window.downloadDebugJson = downloadDebugJson;
window.downloadDebugStateJson = downloadDebugStateJson;

// ===== INIT =====

document.addEventListener('DOMContentLoaded', async () => {
  (document.getElementById('ff-debug-icon-off') as HTMLImageElement).src = bugOffUrl;
  (document.getElementById('ff-debug-icon-on') as HTMLImageElement).src = bugUrl;
  (document.getElementById('ff-debug-state-icon') as HTMLImageElement).src = bugUrl;

  const prefs = loadPrefs();
  // Avant tout set*() : ils appellent savePrefs(), qui écrirait une config vide.
  if (typeof prefs.simpleSite === 'string') _preferredSimpleSite = prefs.simpleSite;
  restoreAdvSites(prefs.advSites);
  // Mission garantie / ou remboursé : au moins une des deux cases (préférences d'avant la
  // v7.19.0 : les deux).
  if (prefs.allowMissionGuaranteed === false || prefs.allowMissionConditional === false) {
    _allowMissionGuaranteed = prefs.allowMissionGuaranteed !== false;
    _allowMissionConditional = prefs.allowMissionConditional !== false || !_allowMissionGuaranteed;
  }
  if (prefs.seqTiming && Array.isArray(prefs.seqTiming.sports) && prefs.seqTiming.default) _seqTimingCustom = prefs.seqTiming;
  // v7.24.0 : issues max. à la mission par site, mises minimales par site.
  if (Number.isInteger(prefs.maxMissionIssues) && prefs.maxMissionIssues > 0) _maxMissionIssues = prefs.maxMissionIssues;
  if (prefs.minStakesOn === false) {
    _minStakesOn = false;
    const cb = document.getElementById('ff-cb-min-stakes') as HTMLInputElement | null;
    if (cb) cb.checked = false;
  }
  if (prefs.minStakesCustom && typeof prefs.minStakesCustom === 'object') {
    for (const [s, v] of Object.entries(prefs.minStakesCustom)) {
      if (v === null || (typeof v === 'number' && v > 0)) _minStakesCustom[s] = v as number | null;
    }
  }
  if (prefs.betType) setBetType(prefs.betType);
  if (prefs.simpleCashObjective) setObjective(prefs.simpleCashObjective);

  setAmountMode((prefs.simpleAmountMode as any) || 'mise_totale');

  if (prefs.simpleAmount) {
    _simpleAmount = prefs.simpleAmount;
    const i = document.getElementById('ff-amount-input') as HTMLInputElement;
    if (i) i.value = String(prefs.simpleAmount);
  }

  if (prefs.advancedMode != null) {
    const cb = document.getElementById('ff-advanced-cb') as HTMLInputElement;
    if (cb) cb.checked = prefs.advancedMode;
    setAdvancedMode(prefs.advancedMode);
  }
  if (Array.isArray(prefs.allowedNLegs) && prefs.allowedNLegs.length > 0) {
    _allowedNLegs = new Set(prefs.allowedNLegs);
    document.querySelectorAll('.ff-nlegs-btn').forEach(b =>
      b.classList.toggle('ff-btn--active', _allowedNLegs.has(+(b as HTMLElement).dataset.n!))
    );
  }
  if (prefs.simpleCoteMin > 0) {
    _simpleCoteMin = prefs.simpleCoteMin;
    const i = document.getElementById('ff-filter-odds') as HTMLInputElement;
    if (i) i.value = String(prefs.simpleCoteMin);
  }
  if (prefs.simpleCoteMinSel > 0) {
    _simpleCoteMinSel = prefs.simpleCoteMinSel;
    const i = document.getElementById('ff-min-odds-sel') as HTMLInputElement;
    if (i) i.value = String(prefs.simpleCoteMinSel);
  }
  if (prefs.simpleBoostPct > 0) {
    _simpleBoostPct = prefs.simpleBoostPct;
    const i = document.getElementById('ff-boost-pct') as HTMLInputElement;
    if (i) i.value = String(prefs.simpleBoostPct);
  }
  // Method toggles from prefs
  if (prefs.allowSeq != null) {
    _allowSeq = prefs.allowSeq;
    const cb = document.getElementById('ff-cb-seq') as HTMLInputElement;
    if (cb) cb.checked = _allowSeq;
  }
  if (prefs.allowSimult != null) {
    _allowSimult = prefs.allowSimult;
    const cb = document.getElementById('ff-cb-simult') as HTMLInputElement;
    if (cb) cb.checked = _allowSimult;
  }
  if (prefs.allowUni != null) {
    _allowUni = prefs.allowUni;
    const cb = document.getElementById('ff-cb-uni') as HTMLInputElement;
    if (cb) cb.checked = _allowUni;
  }
  if (prefs.allowMulti != null) {
    _allowMulti = prefs.allowMulti;
    const cb = document.getElementById('ff-cb-multi') as HTMLInputElement;
    if (cb) cb.checked = _allowMulti;
  }
  if (prefs.allowSym != null) {
    _allowSym = prefs.allowSym;
    const cb = document.getElementById('ff-cb-sym') as HTMLInputElement;
    if (cb) cb.checked = _allowSym;
  }
  if (prefs.allowAsymLight != null) {
    _allowAsymLight = prefs.allowAsymLight;
    const cb = document.getElementById('ff-cb-asym-light') as HTMLInputElement;
    if (cb) cb.checked = _allowAsymLight;
  }
  if (prefs.allowAsym != null) {
    _allowAsym = prefs.allowAsym;
    const cb = document.getElementById('ff-cb-asym') as HTMLInputElement;
    if (cb) cb.checked = _allowAsym;
  }
  updateMethodAvailability();
  updateMissionCoverageAvailability();

  // Load coverage rules and sites info in parallel
  try {
    const [rulesRes, sitesRes, durationsRes] = await Promise.all([
      fetch('../../assets/coverage-rules.json'),
      fetch('../../assets/sites-informations.json'),
      fetch('../../assets/sport-durations.json'),
    ]);
    if (!rulesRes.ok) throw new Error(`coverage-rules.json HTTP ${rulesRes.status}`);
    _coverageRules = await rulesRes.json();
    if (sitesRes.ok) _sitesInfo = await sitesRes.json();
    if (durationsRes.ok) {
      const { _doc, ...t } = await durationsRes.json();
      _seqTimingDefault = t as SeqTiming;
    }
    updateSeqTimingStatus();
    updateMinStakesStatus(); // défauts (min_stake) connus maintenant
  } catch (e: any) {
    const errEl = document.getElementById('ff-json-error')!;
    errEl.textContent = `Erreur : impossible de charger les fichiers de config (${e.message}). Ouvrez la page via un serveur local.`;
    (errEl as any).hidden = false;
    return;
  }

  // Auto-paste
  if (new URLSearchParams(location.search).get('autopaste') === '1') {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { JSON.parse(text); (document.getElementById('ff-json') as HTMLTextAreaElement).value = text; onJsonChange(); }
    } catch {}
  }

  // Bouton « Ouvrir dans le Magotculteur » de Betxtractor-3000
  receiveFromBetx3000();

  const param = new URLSearchParams(location.search).get('data');
  if (param) {
    try {
      const bytes = Uint8Array.from(atob(param), c => c.charCodeAt(0));
      (document.getElementById('ff-json') as HTMLTextAreaElement).value = new TextDecoder().decode(bytes);
      onJsonChange();
    } catch {}
  }

  setTimeout(() => {
    if ((document.getElementById('ff-json') as HTMLTextAreaElement).value.trim()) onJsonChange();
  }, 100);

  document.addEventListener('click', e => {
    const p = document.getElementById('ff-col-filter-popover');
    if (!p || (p as any).hidden) return;
    if (!p.contains(e.target as Node) && !(e.target as Element).closest('.ff-th-filter-btn')) closeColFilterPopover();
  });
  document.addEventListener('keydown', e => {
    if ((e as KeyboardEvent).key === 'Escape') closeColFilterPopover();
  });

  // Footer version + widget versions précédentes
  const w = window as any;
  const footerVersion = document.getElementById('footer-version');
  if (footerVersion && w.CURRENT_VERSION) footerVersion.textContent = w.CURRENT_VERSION;

  const versionsWidget = document.getElementById('versions-widget');
  const versionsBtn = document.getElementById('versions-btn');
  const versionsDropdown = document.getElementById('versions-dropdown');
  let versionsLoaded = false;
  if (versionsBtn && versionsDropdown && versionsWidget) {
    versionsBtn.addEventListener('click', () => {
      const isOpen = !(versionsDropdown as any).hidden;
      (versionsDropdown as any).hidden = isOpen;
      if (isOpen || versionsLoaded) return;
      versionsLoaded = true;
      const versions: string[] = w.AVAILABLE_VERSIONS || [];
      if (versions.length === 0) {
        versionsDropdown.innerHTML = '<p class="versions-msg">Aucune version disponible</p>';
      } else {
        versionsDropdown.innerHTML =
          '<p class="versions-header">Versions précédentes</p>' +
          versions.map(v =>
            `<a href="${v}/index.html" class="version-link">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
              ${v}
            </a>`
          ).join('');
      }
    });
    document.addEventListener('click', (e) => {
      if (!versionsWidget.contains(e.target as Node)) (versionsDropdown as any).hidden = true;
    });
  }
});
