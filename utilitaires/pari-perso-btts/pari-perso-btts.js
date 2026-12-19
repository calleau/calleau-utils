/**
 * Pari perso BTTS — promo bet365 « 10 € en paris personnalisés de 3 sélections, cote ≥ 2 ».
 *
 * Les paris personnalisés « BTTS & <3ᵉ sélection> » d'une partition (ex. BTTS & +4,5 / BTTS & -4,5)
 * reviennent à un Back de BTTS Oui à la cote équivalente S = 1 / Σ 1/cote. On les couvre par
 * BTTS Non ailleurs : Lay de BTTS Oui (PIWIx) ou Back de BTTS Non (bookmaker ou exchange).
 *
 * Données : export du Tableau de l'extension Betxtractor (onglet « Pari personnalisé » de bet365,
 * marchés « BTTS & … » et « 1X2 & BTTS »), par « Ouvrir avec… » (presse-papier + ?autopaste=1)
 * ou collé. Les cotes des autres sites viennent de Betxtractor-3000 (POST /api/match), avec la
 * session du hub calleau.org : sans connexion, le bouton « Récupérer » reste inactif.
 * Détail : ARCHITECTURE.md.
 */
(() => {
	'use strict';

	const STORAGE_KEY = 'pari-perso-btts:v1';
	const ENVS = {
		prod: { betx: 'https://betxtractor-3000.calleau.org', auth: 'https://auth.calleau.org', cotorico: 'https://cotorico.calleau.org' },
		uat:  { betx: 'https://uat.betxtractor-3000.calleau.org', auth: 'https://uat.auth.calleau.org', cotorico: 'https://uat.cotorico.calleau.org' },
	};
	const SITES = ['Betclic', 'Unibet', 'Winamax', 'PMU', 'Betify', 'PIWIx'];
	const SOURCE = 'Bet365';

	const $ = id => document.getElementById(id);
	const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
	const fmt = (n, d = 2) => Number.isFinite(n) ? n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
	const eur = n => `${fmt(n)} €`;
	const signed = n => `${n > 0 ? '+' : ''}${eur(n)}`;

	// ── État ────────────────────────────────────────────────────────────────

	const state = {
		stake: 10, min: 2, com: 3, env: 'prod', json: '', eventKey: null,
		sites: [...SITES], fetched: {}, simple: true, combo: true,
		data: null, conn: { status: 'checking' }, busy: false, onlyValid: true,
		// Enregistrement dans Cotorico (v1.3.0) : seulement si le compte y est ADMIN (GET /api/pari-perso = 200)
		cotorico: { status: 'unknown' },
		debug: false,
		// Matchs cochés pour la récupération (v1.5.0) : choix explicites { key: bool } ; sinon coché si pas commencé
		picks: {}, fetching: null,
	};

	function load() {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
			for (const k of ['stake', 'min', 'com', 'env', 'json', 'eventKey', 'sites', 'fetched', 'onlyValid', 'simple', 'combo', 'picks']) if (saved[k] !== undefined) state[k] = saved[k];
		} catch { /* stockage indisponible : valeurs par défaut */ }
		const env = new URLSearchParams(location.search).get('betx');
		if (env && ENVS[env]) state.env = env;
		if (!ENVS[state.env]) state.env = 'prod';
	}

	function save() {
		try {
			const { stake, min, com, env, json, eventKey, sites, fetched, onlyValid, simple, combo, picks } = state;
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ stake, min, com, env, json, eventKey, sites, fetched, onlyValid, simple, combo, picks }));
		} catch { /* quota, navigation privée */ }
	}

	// ── Debug : journal daté des actions, mode debug, téléchargement (v1.4.0) ─

	const JOURNAL_KEY = 'pari-perso-btts:journal';
	const DEBUG_KEY = 'pari-perso-btts:debug';
	const JOURNAL_MAX = 500;
	let journal = [];
	// Derniers échanges complets (mémoire seulement, dans le fichier de debug)
	const exchanges = { match: null, cotorico: null };

	function loadJournal() {
		try {
			const saved = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '[]');
			journal = Array.isArray(saved) ? saved : [];
			state.debug = localStorage.getItem(DEBUG_KEY) === '1';
		} catch { journal = []; }
	}

	/** Ajoute une action datée au journal (gardé dans le navigateur, JOURNAL_MAX entrées au plus). */
	function log(action, details) {
		journal.push({ at: new Date().toISOString(), action, ...(details && Object.keys(details).length ? { details } : {}) });
		if (journal.length > JOURNAL_MAX) journal = journal.slice(-JOURNAL_MAX);
		try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal)); } catch { /* quota, navigation privée */ }
		if (state.debug && typeof document !== 'undefined') renderJournal();
	}

	// ── Lecture de l'export ─────────────────────────────────────────────────

	const isPersoMarket = m => /^BTTS & /.test(m) || m === '1X2 & BTTS';
	const oddsOf = (markets, m, issue, site = SOURCE) => {
		const v = markets?.[m]?.[issue]?.[site];
		return v && typeof v.odds === 'number' ? v.odds : null;
	};

	/** Export du Tableau → matchs qui ont des paris perso bet365. */
	function parseExport(text) {
		if (!text.trim()) return { events: {}, error: null };
		let data;
		try { data = JSON.parse(text); } catch (e) { return { events: {}, error: `JSON invalide : ${e.message}` }; }
		if (data && data.format === 'betx3000-export' && data.tableau) data = data.tableau;
		const events = {};
		for (const [key, entry] of Object.entries(data || {})) {
			if (!entry || typeof entry !== 'object' || !entry.markets) continue;
			const has = Object.keys(entry.markets).some(m => isPersoMarket(m)
				&& Object.keys(entry.markets[m]).some(i => oddsOf(entry.markets, m, i)));
			if (has) events[key] = entry;
		}
		if (!Object.keys(events).length) {
			return { events, error: "Aucun pari personnalisé bet365 dans ce JSON (marchés « BTTS & … » ou « 1X2 & BTTS », extension ≥ 7.4.50)" };
		}
		return { events, error: null };
	}

	// ── Partitions de BTTS Oui (paris perso bet365) ─────────────────────────

	const shortMarket = m => m.replace(/^BTTS & /, '');

	function issueLabel(entry, market, issue) {
		const o = entry.opponents || {};
		const side = s => (s === '1' ? o['1'] : s === '2' ? o['2'] : s === 'X' ? 'Nul' : s) || s;
		if (market === '1X2 & BTTS') return side(issue.split(' & ')[0]);
		if (/^1X2|^Le plus de/.test(shortMarket(market)) && /^[12X]$/.test(issue)) return side(issue);
		return issue;
	}

	/**
	 * Façons de jouer une issue : bet365 (pari perso) et, pour les autres sites, toute cote simple
	 * (bookmaker) du même marché — combos Betclic MyCombi / Unibet MyBet récupérés (v1.2.0).
	 */
	function legOptions(markets, market, issue) {
		const options = [];
		for (const [site, v] of Object.entries(markets?.[market]?.[issue] || {})) {
			if (v && typeof v.odds === 'number' && v.odds > 1) options.push({ site, odds: v.odds, combo: !!v.combo });
		}
		return options.sort((a, b) => (b.site === SOURCE) - (a.site === SOURCE) || b.odds - a.odds);
	}

	/**
	 * Ensembles de paris perso qui couvrent exactement « BTTS Oui » (une seule issue gagne) :
	 * + / - d'une même ligne, Oui / Non, « a-b buts - Oui / Non », 1 / X / 2, MT1 / MT2 / Égalité,
	 * 1X2 & BTTS, double chance + l'issue restante du 1X2 & BTTS. Chaque issue garde ses façons de
	 * la jouer (`options`) ; au moins une issue doit pouvoir se jouer chez bet365 (la promo).
	 * @param markets - cotes de tous les sites (défaut : celles de l'export, bet365 seul)
	 */
	function buildPartitions(entry, markets = entry.markets || {}) {
		const out = [];
		const leg = (market, issue) => ({ market, issue, label: `${shortMarket(market)} : ${issueLabel(entry, market, issue)}`, options: legOptions(markets, market, issue) });
		const add = (label, legs) => {
			if (legs.length >= 2 && legs.every(l => l.options.length) && legs.some(l => l.options.some(o => o.site === SOURCE))) out.push({ label, legs });
		};
		for (const m of Object.keys(markets).filter(isPersoMarket)) {
			const issues = Object.keys(markets[m]).filter(i => legOptions(markets, m, i).length);
			const has = i => issues.includes(i);
			const name = shortMarket(m);
			for (const i of issues) {
				const line = /^\+(.+)$/.exec(i);
				if (line && has(`-${line[1]}`)) add(`${name} ±${line[1]}`, [leg(m, i), leg(m, `-${line[1]}`)]);
				const range = /^(.+) - Oui$/.exec(i);
				if (range && has(`${range[1]} - Non`)) add(`${name} ${range[1]}`, [leg(m, i), leg(m, `${range[1]} - Non`)]);
			}
			if (has('Oui') && has('Non')) add(name, [leg(m, 'Oui'), leg(m, 'Non')]);
			if (['1', 'X', '2'].every(has)) add(name, ['1', 'X', '2'].map(i => leg(m, i)));
			if (['MT1', 'MT2', 'Égalité'].every(has)) add(name, ['MT1', 'MT2', 'Égalité'].map(i => leg(m, i)));
			if (m === '1X2 & BTTS' && ['1 & Oui', 'X & Oui', '2 & Oui'].every(has)) add('Résultat du match', ['1 & Oui', 'X & Oui', '2 & Oui'].map(i => leg(m, i)));
		}
		for (const [dc, rest] of [['1X', '2 & Oui'], ['X2', '1 & Oui'], ['12', 'X & Oui']]) {
			if (legOptions(markets, 'BTTS & DC', dc).length && legOptions(markets, '1X2 & BTTS', rest).length) {
				add(`DC ${dc} + ${issueLabel(entry, '1X2 & BTTS', rest)}`, [leg('BTTS & DC', dc), leg('1X2 & BTTS', rest)]);
			}
		}
		return out;
	}

	// ── Couverture de BTTS Non ──────────────────────────────────────────────

	/** Cotes des autres sites : Lay de BTTS Oui (exchange), Back de BTTS Non (bookmaker ou exchange). */
	function coverOptions(markets) {
		const options = [];
		for (const [site, v] of Object.entries(markets?.BTTS?.Oui || {})) {
			if (site !== SOURCE && v?.Lay?.odds > 1) options.push({ type: 'lay', site, odds: v.Lay.odds, amount: v.Lay.amount ?? null });
		}
		for (const [site, v] of Object.entries(markets?.BTTS?.Non || {})) {
			if (site === SOURCE || !v) continue;
			if (typeof v.odds === 'number' && v.odds > 1) options.push({ type: 'back', site, odds: v.odds });
			else if (v.Back?.odds > 1) options.push({ type: 'back', site, odds: v.Back.odds, exchange: true, amount: v.Back.amount ?? null });
		}
		return options;
	}

	/**
	 * Couverture de BTTS Non pour un retour R si BTTS et une mise totale W (tous sites), même
	 * résultat dans les deux cas :
	 *   Lay à L, commission c : mise m = R / (L − c), responsabilité m·(L − 1), résultat R − W − m·(L − 1)
	 *   Back Non à N (bookmaker) : mise n = R / N ; exchange : n = R / (1 + (N − 1)(1 − c)) ; résultat R − W − n
	 */
	function cover(option, R, W, c) {
		if (option.type === 'lay') {
			const stake = R / (option.odds - c);
			const liability = stake * (option.odds - 1);
			return { ...option, stake, liability, cash: liability, profit: R - W - liability };
		}
		const stake = option.exchange ? R / (1 + (option.odds - 1) * (1 - c)) : R / option.odds;
		return { ...option, stake, cash: stake, profit: R - W - stake };
	}

	/** Toutes les répartitions des issues entre leurs sites (produit des options). */
	function assignments(legs) {
		return legs.reduce((acc, l) => acc.flatMap(a => l.options.map(o => [...a, o])), [[]]);
	}

	/**
	 * Une répartition : les paris bet365 font la mise T (la promo), les autres issues sont misées
	 * ailleurs pour le même retour R = T / Σ_bet365 1/o ; mise totale W = R · Σ 1/o, cote
	 * équivalente S = 1 / Σ 1/o. Score : résultat couvert, sinon R − W (résultat si BTTS).
	 */
	function scoreAssignment(partition, chosen, covers, T, c) {
		const inv365 = chosen.reduce((s, o) => s + (o.site === SOURCE ? 1 / o.odds : 0), 0);
		const invAll = chosen.reduce((s, o) => s + 1 / o.odds, 0);
		const R = T / inv365, W = R * invAll, S = 1 / invAll;
		const raw = chosen.map(o => R / o.odds);
		// Mises au centime ; la dernière mise bet365 complète T
		const stakes = raw.map(x => Math.round(x * 100) / 100);
		const last = chosen.map(o => o.site).lastIndexOf(SOURCE);
		stakes[last] = Math.round((T - stakes.reduce((a, b, i) => a + (i !== last && chosen[i].site === SOURCE ? b : 0), 0)) * 100) / 100;
		const options = covers.map(o => cover(o, R, W, c)).sort((a, b) => b.profit - a.profit);
		const best = options[0] || null;
		return { chosen, S, R, W, stakes, options, best, score: best ? best.profit : R - W };
	}

	function evaluate(partition, covers, T, minOdds, c) {
		const all = assignments(partition.legs).filter(ch => ch.some(o => o.site === SOURCE));
		const okMin = ch => ch.every(o => o.site !== SOURCE || o.odds >= minOdds);
		const pick = list => list.map(ch => scoreAssignment(partition, ch, covers, T, c)).sort((a, b) => b.score - a.score)[0] || null;
		const valid = all.filter(okMin);
		const top = pick(valid.length ? valid : all);
		const only365 = all.find(ch => ch.every(o => o.site === SOURCE));
		const legs = partition.legs.map((l, i) => ({ ...l, site: top.chosen[i].site, odds: top.chosen[i].odds, combo: top.chosen[i].combo }));
		return {
			...partition, ...top, legs,
			valid: valid.length > 0,
			mixed: top.chosen.some(o => o.site !== SOURCE),
			// Comparaisons : tout chez bet365 (si la meilleure répartition est mixte), ou la meilleure avec un combo
			only365: only365 && top.chosen.some(o => o.site !== SOURCE) ? scoreAssignment(partition, only365, covers, T, c) : null,
			bestMixed: top.chosen.every(o => o.site === SOURCE) ? pick(valid.filter(ch => ch.some(o => o.site !== SOURCE))) : null,
		};
	}

	// ── Connexion à Betxtractor-3000 ────────────────────────────────────────

	const env = () => ENVS[state.env];

	/** Accès à Cotorico (compte ADMIN) : sinon rien n'est envoyé ni affiché. */
	async function checkCotorico() {
		let http = null;
		try {
			const r = await fetch(`${env().cotorico}/api/pari-perso`, { credentials: 'include' });
			http = r.status;
			const body = r.ok ? await r.json() : null;
			state.cotorico = body?.enabled ? { status: 'ok', user: body.user } : { status: 'off' };
		} catch (error) {
			state.cotorico = { status: 'off', error: error.message };
		}
		log('Accès Cotorico', { env: state.env, status: state.cotorico.status, http, ...(state.cotorico.error ? { error: state.cotorico.error } : {}) });
		renderConn();
	}

	/**
	 * Envoi à Cotorico après une récupération réussie : match avec les cotes de tous les sites, réglages, récupération
	 * Betxtractor-3000 et meilleure option de l'utilitaire. Cotorico enregistre (un scan) et fait calculer le Magotculteur.
	 */
	async function sendToCotorico(key, entry, result) {
		if (state.cotorico.status !== 'ok') return null;
		const { top } = analysis(entry, key);
		const payload = {
			key,
			event: { ...entry, markets: mergedMarkets(entry, key) },
			settings: { stake: num(state.stake), minOdds: num(state.min), commission: num(state.com) },
			fetch: {
				env: state.env, competition: result.competition?.canonical ?? null, match: result.match?.key ?? null,
				sites: (result.sites || []).map(s => ({ site: s.site, ok: !!s.ok, ...(s.error ? { error: s.error } : {}) })),
				combos: (result.combos || []).map(c => ({ site: c.site, odds: c.odds?.length || 0, errors: c.errors?.length || 0, ...(c.error ? { error: c.error } : {}) })),
			},
			utility: {
				version: window.CURRENT_VERSION || null,
				best: top ? {
					label: top.label, S: top.S, profit: top.best ? top.best.profit : null,
					legs: top.legs.map((l, i) => ({ label: `BTTS & ${l.label}`, site: l.site, odds: l.odds, stake: top.stakes[i] })),
					cover: top.best ? { type: top.best.type, site: top.best.site, odds: top.best.odds, stake: top.best.stake } : null,
				} : null,
			},
		};
		exchanges.cotorico = { at: new Date().toISOString(), request: payload, response: null };
		let out;
		try {
			const r = await fetch(`${env().cotorico}/api/pari-perso`, {
				method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
			});
			const body = await r.json().catch(() => ({}));
			exchanges.cotorico.response = { http: r.status, body };
			out = r.ok ? { scanId: body.scanId, url: body.url } : { error: body.error || `HTTP ${r.status}` };
		} catch (error) {
			exchanges.cotorico.response = { error: error.message };
			out = { error: error.message };
		}
		log('Envoi Cotorico', { key, ...(out.scanId ? { scanId: out.scanId } : { error: out.error }), http: exchanges.cotorico.response.http ?? null });
		return out;
	}

	async function checkConn() {
		state.conn = { status: 'checking' };
		renderConn();
		let http = null;
		try {
			const r = await fetch(`${env().betx}/api/me`, { credentials: 'include' });
			http = r.status;
			if (r.ok) {
				const me = await r.json();
				state.conn = { status: 'ok', who: me.user?.email || me.user?.name || 'connecté' };
			} else if (r.status === 403) {
				state.conn = { status: 'ko', reason: 'Compte non autorisé sur Betxtractor-3000' };
			} else {
				state.conn = { status: 'ko', reason: 'Non connecté', login: true };
			}
		} catch {
			state.conn = { status: 'ko', reason: 'Betxtractor-3000 injoignable (ou version < 0.55.0)', login: true };
		}
		log('Connexion Betxtractor-3000', { env: state.env, status: state.conn.status, http, ...(state.conn.who ? { who: state.conn.who } : { reason: state.conn.reason }) });
		renderConn();
	}

	function renderConn() {
		const el = $('pp-conn-status');
		const c = state.conn;
		el.className = 'pp-conn-status' + (c.status === 'ok' ? ' is-ok' : c.status === 'ko' ? ' is-ko' : '');
		el.textContent = c.status === 'checking' ? 'Vérification de la connexion…' : c.status === 'ok' ? `Connecté : ${c.who}` : c.reason;
		if (c.status === 'ok' && state.cotorico.status === 'ok') el.textContent += ' · enregistré dans Cotorico';
		const login = $('pp-login');
		login.hidden = !(c.status === 'ko' && c.login);
		const back = new URL(location.href);
		back.searchParams.delete('autopaste');
		if (state.env !== 'prod') back.searchParams.set('betx', state.env); else back.searchParams.delete('betx');
		login.href = `${env().auth}/login?redirect=${encodeURIComponent(back.toString())}`;
		renderFetchButton();
	}

	function renderFetchButton() {
		const picked = pickedKeys();
		const ready = state.conn.status === 'ok' && picked.length && state.sites.length && (state.simple || state.combo) && !state.busy;
		$('pp-fetch').disabled = !ready;
		$('pp-fetch').textContent = picked.length > 1 ? `Récupérer (${picked.length} matchs)` : 'Récupérer';
		$('pp-fetch').title = state.conn.status !== 'ok' ? 'Connecte-toi à Betxtractor-3000 pour récupérer les cotes'
			: !currentEvent() ? 'Charge d\'abord un export bet365' : !picked.length ? 'Coche au moins un match'
			: !state.sites.length ? 'Choisis au moins un site'
			: !(state.simple || state.combo) ? 'Coche « Marchés simples », « Combo » ou les deux' : '';
	}

	// ── Récupération sur les autres sites ───────────────────────────────────

	function currentEvent() {
		const events = state.data?.events || {};
		return events[state.eventKey] || null;
	}

	/** Match commencé (coup d'envoi passé) : plus proposé par les sites, décoché par défaut. */
	const isStarted = entry => { const t = new Date(entry?.dateTime).getTime(); return Number.isFinite(t) && t <= Date.now(); };

	/** Matchs de l'export, par coup d'envoi. */
	function eventKeys() {
		const events = state.data?.events || {};
		return Object.keys(events).sort((a, b) => (new Date(events[a].dateTime) - new Date(events[b].dateTime)) || a.localeCompare(b));
	}

	const isPicked = key => state.picks[key] ?? !isStarted(state.data?.events?.[key]);
	const pickedKeys = () => eventKeys().filter(isPicked);

	/** Combos à demander : issues bet365 des paris perso que Betclic / Unibet savent calculer. */
	const COMBO_MARKETS = ['1X2 & BTTS', 'BTTS & 1X2 MT1', 'BTTS & DC', 'BTTS & Total buts'];
	function comboRequests(entry) {
		const out = [];
		for (const market of COMBO_MARKETS) {
			for (const issue of Object.keys(entry.markets?.[market] || {})) if (oddsOf(entry.markets, market, issue)) out.push({ market, issue });
		}
		return out;
	}

	/**
	 * Récupère les matchs cochés, l'un après l'autre (v1.5.0 : un seul appel à la fois, pour ne pas multiplier les
	 * requêtes de Betxtractor-3000 vers les sites). Chaque match réussi est envoyé à Cotorico.
	 */
	async function fetchSelected() {
		const keys = pickedKeys();
		if (!keys.length || state.busy || state.conn.status !== 'ok') return;
		state.busy = true;
		renderFetchButton();
		const started = Date.now();
		const info = $('pp-fetch-info');
		const events = state.data.events;
		let step = 0;
		const tick = () => {
			const where = keys.length > 1 ? ` (${step + 1}/${keys.length} : ${events[keys[step]]?.nom_event || keys[step]})` : '';
			info.textContent = `Récupération en cours${where}… ${Math.round((Date.now() - started) / 1000)} s`;
		};
		tick();
		const timer = setInterval(tick, 1000);
		if (keys.length > 1) log('Récupération groupée lancée', { keys });
		const failed = [];
		let found = 0, attempted = 0;
		try {
			for (; step < keys.length; step++) {
				tick();
				state.fetching = keys[step];
				render();
				attempted++;
				const out = await fetchOne(keys[step]);
				if (out.error) failed.push({ key: keys[step], error: out.error });
				else if (out.found) found++;
				// Session perdue : inutile d'essayer les suivants
				if (out.error && /401|connexion/i.test(out.error)) { checkConn(); break; }
			}
		} finally {
			clearInterval(timer);
			state.fetching = null;
			state.busy = false;
			const s = Math.round((Date.now() - started) / 1000);
			if (keys.length === 1) {
				info.textContent = failed.length ? `Échec : ${failed[0].error}` : `Récupéré en ${s} s`;
			} else {
				const done = attempted - failed.length;
				info.textContent = `${done}/${keys.length} match(s) récupéré(s) en ${s} s, ${found} trouvé(s) chez les autres sites`
					+ (failed.length ? ` · échec : ${failed.map(f => `${events[f.key]?.nom_event || f.key} (${f.error})`).join(' ; ')}` : '');
				log('Récupération groupée terminée', { ms: Date.now() - started, done, found, ...(failed.length ? { failed } : {}) });
			}
			renderFetchButton();
			render();
		}
	}

	/** Un match : POST /api/match, résultat gardé dans state.fetched[key]. → { found } ou { error } */
	async function fetchOne(key) {
		const entry = state.data?.events?.[key];
		if (!entry) return { error: 'match absent des données' };
		const started = Date.now();
		const request = {
			event: {
				opponent1: entry.opponents?.['1'], opponent2: entry.opponents?.['2'],
				datetime: entry.dateTime, competition: entry.competition, sport: entry.sport, site: SOURCE,
			},
			sites: state.sites,
			simple: state.simple,
			combos: state.combo ? comboRequests(entry) : [],
		};
		exchanges.match = { at: new Date(started).toISOString(), env: state.env, request, response: null };
		log('Récupération lancée', { env: state.env, key, sites: state.sites, simple: state.simple, combos: request.combos.length });
		try {
			const r = await fetch(`${env().betx}/api/match`, {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(request),
			});
			const body = await r.json().catch(() => ({}));
			exchanges.match.response = { http: r.status, ms: Date.now() - started, body };
			if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
			log('Récupération terminée', {
				key, ms: Date.now() - started, match: body.match?.key ?? null, competition: body.competition?.canonical ?? null,
				sites: (body.sites || []).map(x => `${x.site} ${x.ok ? `ok ${x.eventCount ?? 0}` : `échec : ${x.error || '?'}`}`),
				combos: (body.combos || []).map(x => `${x.site} ${x.odds?.length || 0} cote(s), ${x.errors?.length || 0} refus${x.error ? ` (${x.error})` : ''}`),
				...(body.candidates?.length ? { candidates: body.candidates } : {}),
			});
			state.fetched[key] = { at: new Date().toISOString(), env: state.env, result: body };
			// Enregistrement automatique (compte ADMIN de Cotorico seulement)
			if (state.cotorico.status === 'ok') {
				state.fetched[key].cotorico = { pending: true };
				sendToCotorico(key, entry, body).then(res => {
					if (state.fetched[key]) state.fetched[key].cotorico = res;
					save();
					renderFetchResult();
				});
			}
			save();
			return { found: !!body.match };
		} catch (error) {
			log('Récupération en échec', { key, ms: Date.now() - started, error: error.message, http: exchanges.match?.response?.http ?? null });
			return { error: error.message };
		}
	}

	/**
	 * Cotes du match : bet365 + autres sites récupérés (opposants inversés : 1 ↔ 2 du 1X2 & BTTS)
	 * + combos (déjà rangés par le serveur dans le sens du match bet365), marqués `combo`.
	 */
	function mergedMarkets(entry, key = state.eventKey) {
		const markets = JSON.parse(JSON.stringify(entry.markets || {}));
		const result = state.fetched[key]?.result;
		for (const c of result?.combos || []) {
			for (const o of c.odds || []) ((markets[o.market] ||= {})[o.issue] ||= {})[c.site] = { odds: o.odds, combo: true };
		}
		const match = result?.match;
		if (!match?.entry?.markets) return markets;
		const flip = issue => issue.replace(/^([12])(?= & )/, s => (s === '1' ? '2' : '1'));
		for (const [m, issues] of Object.entries(match.entry.markets)) {
			for (const [issue, sites] of Object.entries(issues)) {
				const i = match.swapped && m === '1X2 & BTTS' ? flip(issue) : issue;
				for (const [site, v] of Object.entries(sites)) {
					if (site === SOURCE || markets[m]?.[i]?.[site]?.combo) continue;
					((markets[m] ||= {})[i] ||= {})[site] = v;
				}
			}
		}
		return markets;
	}

	// ── Rendu ───────────────────────────────────────────────────────────────

	function renderSites() {
		$('pp-sites').innerHTML = SITES.map(s => `
			<label class="pp-site pp-s-${s}">
				<input type="checkbox" data-site="${s}" ${state.sites.includes(s) ? 'checked' : ''} /> ${s}
			</label>`).join('');
	}

	/**
	 * Matchs de l'export (v1.5.0) : case = à récupérer (décochée par défaut si le match a commencé), ligne cliquée =
	 * match affiché, et pour chacun l'état de la récupération et la meilleure option, pour comparer les matchs.
	 */
	function renderEvents() {
		const events = state.data?.events || {};
		const keys = eventKeys();
		const box = $('pp-events');
		box.hidden = !keys.length;
		if (!keys.length) { box.innerHTML = ''; return; }
		const all = keys.every(isPicked);
		const rows = keys.map(k => {
			const e = events[k];
			const started = isStarted(e);
			const saved = state.fetched[k];
			const fetchCell = state.fetching === k ? '<span class="pp-sub">en cours…</span>'
				: !saved ? '–'
				: `<span class="pp-main ${saved.result?.match ? 'pp-pos' : 'pp-neg'}">${saved.result?.match ? '✓ trouvé' : '✗ introuvable'}</span><span class="pp-sub">${esc(dateLabel(saved.at))}</span>`;
			const { top } = analysis(e, k);
			const bestCell = top ? `<span class="pp-main">${esc(top.label)}</span><span class="pp-sub">cote éq. ${fmt(top.S, 3)}${top.mixed ? ' · avec combo' : ''}</span>` : '<span class="pp-sub">aucune partition jouable</span>';
			const profit = top?.best ? `<span class="${top.best.profit >= 0 ? 'pp-pos' : 'pp-neg'}">${signed(top.best.profit)}</span>` : '–';
			return `
				<tr data-key="${esc(k)}" class="${k === state.eventKey ? 'is-current' : ''} ${started ? 'is-started' : ''}">
					<td><input type="checkbox" class="check" data-pick="${esc(k)}" ${isPicked(k) ? 'checked' : ''} ${state.busy ? 'disabled' : ''} aria-label="Récupérer ${esc(e.nom_event || k)}" /></td>
					<td><span class="pp-main">${esc(e.nom_event || k)}</span><span class="pp-sub">${esc(e.competition || '')}</span></td>
					<td>${esc(dateLabel(e.dateTime))}${started ? '<span class="pp-sub pp-neg">commencé</span>' : ''}</td>
					<td>${fetchCell}</td>
					<td>${bestCell}</td>
					<td class="pp-num">${profit}</td>
				</tr>`;
		}).join('');
		box.innerHTML = `
			<span class="pp-label">Matchs · coche ceux à récupérer, clique une ligne pour l'afficher</span>
			<div class="pp-table-wrap">
				<table class="pp-table pp-events-table">
					<thead><tr>
						<th><input type="checkbox" class="check" id="pp-pick-all" ${all ? 'checked' : ''} ${state.busy ? 'disabled' : ''} title="Tout cocher / décocher" aria-label="Tout cocher" /></th>
						<th>Match</th><th>Coup d'envoi</th><th>Récupération</th><th>Meilleure option</th><th>Résultat</th>
					</tr></thead>
					<tbody>${rows}</tbody>
				</table>
			</div>`;
	}

	const dateLabel = iso => {
		const d = new Date(iso);
		return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	};

	const siteTag = site => `<span class="pp-tag pp-s-${esc(site)}">${esc(site)}</span>`;

	function coverText(o) {
		if (!o) return '';
		return o.type === 'lay'
			? `Lay BTTS Oui ${siteTag(o.site)} à ${fmt(o.odds)} : mise ${eur(o.stake)}, responsabilité ${eur(o.liability)}`
			: `Back BTTS Non ${siteTag(o.site)} à ${fmt(o.odds)} : mise ${eur(o.stake)}`;
	}

	function renderFetchResult() {
		const box = $('pp-fetch-result');
		const saved = state.fetched[state.eventKey];
		if (!saved) { box.hidden = true; return; }
		const r = saved.result;
		const chips = (r.sites || []).map(s => `<span class="pp-chip ${s.ok ? 'is-ok' : 'is-ko'}" title="${esc(s.error || (s.markets || []).join(', '))}">${esc(s.site)} ${s.ok ? `✓ ${s.eventCount ?? 0} match(s)` : '✗'}</span>`).join('');
		const comboChips = (r.combos || []).map(c => `<span class="pp-chip ${c.odds?.length ? 'is-ok' : 'is-ko'}" title="${esc(c.error || (c.errors || []).map(e => `${e.market} ${e.issue} : ${e.error}`).join('\n'))}">${esc(c.site)} combo ${c.odds?.length ? `✓ ${c.odds.length} cote(s)${c.errors?.length ? `, ${c.errors.length} refus` : ''}` : '✗'}</span>`).join('');
		const errors = [...(r.sites || []), ...(r.combos || []).map(c => ({ ...c, site: `${c.site} combo` }))].filter(s => s.error)
			.map(s => `<div class="pp-sub">${esc(s.site)} : ${esc(s.error)}</div>`).join('');
		const entry = currentEvent();
		const found = r.match
			? `Match trouvé : <b>${esc(r.match.key)}</b> (${esc(r.competition?.canonical || '')})`
			: `<span class="pp-neg"><b>${esc(entry?.nom_event || state.eventKey)}</b> : match introuvable chez les autres sites</span>${r.candidates?.length ? ` — matchs vus dans la fenêtre : ${esc(r.candidates.join(' ; '))}` : ''}`
				+ (isStarted(entry) && new Date(saved.at) >= new Date(entry.dateTime) ? ` <span class="pp-sub">Le match avait déjà commencé (${esc(dateLabel(entry.dateTime))}) : les sites ne le proposent plus. Export bet365 à jour ?</span>` : '');
		const cot = saved.cotorico;
		const cotorico = !cot ? '' : cot.pending ? '<div class="pp-sub">Cotorico : enregistrement…</div>'
			: cot.url ? `<div class="pp-sub">Cotorico : enregistré, calcul du Magotculteur en cours → <a href="${esc(cot.url)}" target="_blank" rel="noopener">voir le scan</a></div>`
			: `<div class="pp-sub pp-neg">Cotorico : échec de l'enregistrement (${esc(cot.error || '?')})</div>`;
		box.innerHTML = `
			<div>${found} · ${esc(dateLabel(saved.at))}${saved.env !== 'prod' ? ' (UAT)' : ''}</div>
			<div class="pp-site-status">${chips}${comboChips}</div>
			${errors}
			${cotorico}`;
		box.hidden = false;
	}

	/** Partitions évaluées et meilleure option jouable, pour un match (rendu et envoi à Cotorico). */
	function analysis(entry, key = state.eventKey) {
		const T = num(state.stake), minOdds = num(state.min), c = num(state.com) / 100;
		const markets = mergedMarkets(entry, key);
		const covers = coverOptions(markets);
		const all = buildPartitions(entry, markets).map(p => evaluate(p, covers, T, minOdds, Number.isFinite(c) ? c : 0));
		all.sort((a, b) => (b.valid - a.valid) || (b.score - a.score));
		return { T, minOdds, c, markets, covers, all, top: all.find(p => p.valid) };
	}

	/** Meilleure option : journal seulement quand elle change (match, partition, sites, cotes, couverture). */
	let lastBest = null;
	function logBest(top) {
		const sig = top ? JSON.stringify([state.eventKey, top.label, top.legs.map(l => [l.site, l.odds]), top.best && [top.best.type, top.best.site, top.best.odds], Math.round((top.best?.profit ?? 0) * 100)]) : `aucune|${state.eventKey}`;
		if (sig === lastBest) return;
		lastBest = sig;
		log('Meilleure option', top ? {
			key: state.eventKey, label: top.label, S: Math.round(top.S * 1000) / 1000,
			legs: top.legs.map((l, i) => `${l.site} ${l.market} ${l.issue} @${l.odds} · ${top.stakes[i]} €`),
			cover: top.best ? `${top.best.type === 'lay' ? 'Lay BTTS Oui' : 'Back BTTS Non'} ${top.best.site} @${top.best.odds} · ${Math.round(top.best.stake * 100) / 100} €` : null,
			profit: top.best ? Math.round(top.best.profit * 100) / 100 : null,
		} : { key: state.eventKey, label: null });
	}

	function render() {
		const entry = currentEvent();
		renderEvents();
		renderFetchResult();
		renderFetchButton();
		const best = $('pp-best'), parts = $('pp-partitions'), others = $('pp-others');
		if (!entry) { best.hidden = parts.hidden = others.hidden = true; return; }

		const { T, minOdds, markets, all, top } = analysis(entry);
		const shown = state.onlyValid ? all.filter(p => p.valid) : all;
		logBest(top);

		// Meilleure option
		if (top) {
			const steps = top.legs.map((l, i) => `<li>${siteTag(l.site)} ${l.site === SOURCE ? 'pari perso' : 'combo'} <b>BTTS & ${esc(l.label)}</b> à ${fmt(l.odds)} : mise <b>${eur(top.stakes[i])}</b></li>`);
			if (top.best) steps.push(`<li>${coverText(top.best)}</li>`);
			best.innerHTML = `
				<div class="card pp-best-card">
					<div class="pp-best-head">
						<h2 class="pp-best-title">${esc(top.label)}</h2>
						<span class="pp-best-match">${esc(entry.nom_event || '')} · ${esc(dateLabel(entry.dateTime))}</span>
					</div>
					<div class="pp-metrics">
						<div><div class="metric-label">Cote équivalente BTTS</div><div class="metric-value">${fmt(top.S, 3)}</div></div>
							<div><div class="metric-label">Retour si BTTS</div><div class="metric-value">${eur(top.R)}</div></div>
							${top.mixed ? `<div><div class="metric-label">Mise totale des paris</div><div class="metric-value">${eur(top.W)}</div></div>` : ''}
						${top.best ? `<div><div class="metric-label">Résultat (hors promo)</div><div class="metric-value ${top.best.profit >= 0 ? 'pos' : 'neg'}">${signed(top.best.profit)}</div></div>` : ''}
					</div>
					<ol class="pp-steps">${steps.join('')}</ol>
					${top.only365?.best && top.best ? `<p class="tip">Tout chez bet365 : ${signed(top.only365.best.profit)} (cote équivalente ${fmt(top.only365.S, 3)}).</p>` : ''}
					${top.bestMixed ? `<p class="tip">Avec un combo ailleurs : ${top.bestMixed.chosen.map((o, i) => `${esc(issueLabel(entry, top.legs[i].market, top.legs[i].issue))} ${siteTag(o.site)} ${fmt(o.odds)}`).join(' · ')} → cote équivalente ${fmt(top.bestMixed.S, 3)}${top.bestMixed.best ? `, ${signed(top.bestMixed.best.profit)}` : ''} : les ${eur(T)} de bet365 font grossir le retour visé, donc toutes les mises (${eur(top.bestMixed.W)} au total) et la couverture.</p>` : ''}
					${top.best ? '' : '<p class="tip">Récupère les cotes des autres sites pour calculer la couverture de BTTS Non (Lay PIWIx ou Back ailleurs).</p>'}
				</div>`;
			best.hidden = false;
		} else {
			best.innerHTML = `<div class="card"><p class="tip">Aucune partition dont tous les paris atteignent la cote ${fmt(minOdds)}. Déplie d'autres marchés dans l'onglet « Pari personnalisé » de bet365 (« Afficher plus ») avant d'extraire.</p></div>`;
			best.hidden = false;
		}

		// Toutes les partitions
		const rows = shown.map(p => `
			<tr class="${p === top ? 'is-best' : ''} ${p.valid ? '' : 'is-invalid'}">
				<td><span class="pp-main">${esc(p.label)}</span></td>
				<td><div class="pp-legs">${p.legs.map((l, i) => `<span class="pp-leg">${esc(issueLabel(entry, l.market, l.issue))} ${siteTag(l.site)} <span class="pp-leg-odds ${l.site === SOURCE && l.odds < minOdds ? 'pp-leg-low' : ''}">${fmt(l.odds)}</span> · ${eur(p.stakes[i])}</span>`).join('')}</div></td>
				<td class="pp-num">${fmt(p.S, 3)}</td>
				<td class="pp-num">${eur(p.R)}</td>
				<td>${p.best ? `<span class="pp-main">${p.best.type === 'lay' ? 'Lay Oui' : 'Back Non'} ${siteTag(p.best.site)} ${fmt(p.best.odds)}</span><span class="pp-sub">mise ${eur(p.best.stake)}${p.best.type === 'lay' ? ` · resp. ${eur(p.best.liability)}` : ''}</span>` : '–'}</td>
				<td class="pp-num ${p.best ? (p.best.profit >= 0 ? 'pp-pos' : 'pp-neg') : ''}">${p.best ? signed(p.best.profit) : '–'}</td>
			</tr>`).join('');
		parts.innerHTML = `
			<h2 class="pp-section-title">Partitions de BTTS Oui</h2>
			<p class="tip">Chaque issue est jouée chez bet365 (pari perso, cote ≥ ${fmt(minOdds)}) ou en combo chez Betclic / Unibet si c'est plus avantageux ; au moins une issue chez bet365, qui reçoit toute la mise de ${eur(T)}.</p>
			<label class="pp-filter"><input type="checkbox" class="check" id="pp-only-valid" ${state.onlyValid ? 'checked' : ''} /> Seulement les partitions jouables (paris bet365 à ${fmt(minOdds)} ou plus) : ${all.filter(p => p.valid).length} sur ${all.length}</label>
			<div class="pp-table-wrap">
				<table class="pp-table">
					<thead><tr><th>Partition</th><th>Paris (site · cote · mise)</th><th>Cote éq.</th><th>Retour si BTTS</th><th>Couverture</th><th>Résultat</th></tr></thead>
					<tbody>${rows || '<tr><td colspan="6">Aucune partition</td></tr>'}</tbody>
				</table>
			</div>`;
		parts.hidden = false;

		// Toutes les cotes : bet365 (paris perso) puis les sites récupérés, un groupe de lignes par marché
		const allSites = new Set();
		for (const issues of Object.values(markets)) for (const bySite of Object.values(issues)) for (const s of Object.keys(bySite)) allSites.add(s);
		const sites = [SOURCE, ...SITES.filter(s => allSites.has(s)), ...[...allSites].filter(s => s !== SOURCE && !SITES.includes(s)).sort()]
			.filter(s => allSites.has(s));
		const cell = v => !v ? '–' : typeof v.odds === 'number' ? `${fmt(v.odds)}${v.combo ? '<sup title="combo (pari sur mesure)">c</sup>' : ''}`
			: `${v.Back?.odds ? `B ${fmt(v.Back.odds)}` : ''}${v.Back?.odds && v.Lay?.odds ? ' · ' : ''}${v.Lay?.odds ? `L ${fmt(v.Lay.odds)}` : ''}` || '–';
		// Ordre : 1X2 & BTTS, paris perso « BTTS & … » (ordre de l'export), puis les autres marchés
		const order = m => (m === '1X2 & BTTS' ? 0 : /^BTTS & /.test(m) ? 1 : m === 'BTTS' ? 2 : 3);
		const marketNames = Object.keys(markets).map((m, i) => ({ m, i })).sort((a, b) => (order(a.m) - order(b.m)) || (a.i - b.i)).map(x => x.m);
		const groups = marketNames.map(m => {
			const rowsOf = Object.entries(markets[m]).filter(([, bySite]) => sites.some(s => bySite[s]))
				.map(([issue, bySite]) => `<tr><td>${esc(issueLabel(entry, m, issue))}</td>${sites.map(s => `<td class="pp-num">${cell(bySite[s])}</td>`).join('')}</tr>`);
			return rowsOf.length ? `<tr class="pp-group"><th colspan="${sites.length + 1}">${esc(m)}</th></tr>${rowsOf.join('')}` : '';
		}).join('');
		others.innerHTML = `
			<h2 class="pp-section-title">Toutes les cotes</h2>
			<p class="tip">bet365 : cotes des paris personnalisés (sélections du ticket comprises) ; autres sites : cotes simples, ou combo (ᶜ : MyCombi, MyBet) pour les marchés « BTTS & … ». Exchange : B = Back, L = Lay.</p>
			<div class="pp-table-wrap">
				<table class="pp-table">
					<thead><tr><th>Issue</th>${sites.map(s => `<th>${siteTag(s)}</th>`).join('')}</tr></thead>
					<tbody>${groups}</tbody>
				</table>
			</div>`;
		others.hidden = !groups;
	}

	// ── Mode debug ──────────────────────────────────────────────────────────

	function toggleDebug() {
		state.debug = !state.debug;
		try { localStorage.setItem(DEBUG_KEY, state.debug ? '1' : '0'); } catch { /* navigation privée */ }
		log('Mode debug', { on: state.debug });
		renderDebug();
	}

	function renderDebug() {
		$('pp-debug-btn').classList.toggle('pp-debug-btn--active', state.debug);
		$('pp-debug-icon-off').hidden = state.debug;
		$('pp-debug-icon-on').hidden = !state.debug;
		$('pp-debug').hidden = !state.debug;
		if (state.debug) renderJournal();
	}

	/** Dernières actions (les plus récentes d'abord). */
	function renderJournal() {
		const el = $('pp-debug-journal');
		if (!el) return;
		const time = iso => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
		const rows = journal.slice(-60).reverse().map(j => `
			<tr><td class="pp-num">${esc(time(j.at))}</td><td>${esc(j.action)}</td><td class="pp-debug-details">${j.details ? esc(JSON.stringify(j.details)) : ''}</td></tr>`).join('');
		el.innerHTML = `<table class="pp-table pp-debug-table"><thead><tr><th>Quand</th><th>Action</th><th>Détails</th></tr></thead><tbody>${rows}</tbody></table>`;
		$('pp-debug-count').textContent = `${journal.length} action(s) gardée(s), ${JOURNAL_MAX} au plus`;
	}

	/**
	 * Fichier de debug : version, page, réglages, connexions, données (texte collé et matchs lus), analyse du match
	 * affiché (cotes fusionnées, couvertures, toutes les partitions évaluées), récupérations gardées, derniers échanges
	 * complets avec Betxtractor-3000 et Cotorico, historique daté des actions.
	 */
	function debugPayload() {
		const entry = currentEvent();
		let analysisOut = null;
		if (entry) {
			const a = analysis(entry);
			analysisOut = { T: a.T, minOdds: a.minOdds, commission: a.c, markets: a.markets, covers: a.covers, partitions: a.all, top: a.top || null };
		}
		return {
			_meta: {
				timestamp: new Date().toISOString(),
				version: window.CURRENT_VERSION || 'dev',
				url: location.href,
				userAgent: navigator.userAgent,
				instances: ENVS[state.env],
			},
			settings: {
				stake: state.stake, min: state.min, com: state.com, env: state.env, sites: state.sites,
				simple: state.simple, combo: state.combo, onlyValid: state.onlyValid, eventKey: state.eventKey,
				picked: pickedKeys(),
			},
			connections: { betxtractor3000: state.conn, cotorico: state.cotorico },
			data: { json: state.json, events: state.data?.events || {}, error: state.data?.error || null },
			analysis: analysisOut,
			fetched: state.fetched,
			lastExchanges: exchanges,
			history: journal,
		};
	}

	function downloadDebug() {
		log('Téléchargement du debug');
		const blob = new Blob([JSON.stringify(debugPayload(), null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `pari-perso-btts-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	// ── Événements ──────────────────────────────────────────────────────────

	let jsonLogTimer = null;
	function onJson(source = 'saisie') {
		state.json = $('pp-json').value;
		state.data = parseExport(state.json);
		clearTimeout(jsonLogTimer);
		jsonLogTimer = setTimeout(() => log('Données chargées', {
			source, octets: state.json.length, matchs: Object.keys(state.data.events),
			...(state.data.error ? { erreur: state.data.error } : {}),
		}), source === 'saisie' ? 800 : 0);
		const err = $('pp-error');
		err.hidden = !state.data.error;
		err.textContent = state.data.error || '';
		const keys = eventKeys();
		if (!keys.includes(state.eventKey)) state.eventKey = keys.find(k => !isStarted(state.data.events[k])) || keys[0] || null;
		// Choix de cases des matchs qui ne sont plus dans les données : oubliés
		state.picks = Object.fromEntries(Object.entries(state.picks || {}).filter(([k]) => keys.includes(k)));
		save();
		render();
	}

	function bind() {
		for (const [id, key] of [['pp-stake', 'stake'], ['pp-min', 'min'], ['pp-com', 'com']]) {
			$(id).value = String(state[key]).replace('.', ',');
			$(id).addEventListener('input', () => { state[key] = num($(id).value); save(); render(); });
			$(id).addEventListener('change', () => log('Réglage', { [key]: state[key] }));
		}
		$('pp-json').value = state.json;
		$('pp-json').addEventListener('input', () => onJson('saisie'));
		$('pp-paste').addEventListener('click', async () => {
			try { $('pp-json').value = await navigator.clipboard.readText(); onJson('bouton Coller'); }
			catch (error) { log('Bouton Coller refusé', { error: error.message }); $('pp-json').focus(); }
		});
		$('pp-reset').addEventListener('click', () => {
			$('pp-json').value = '';
			state.fetched = {};
			$('pp-fetch-info').textContent = '';
			log('Tout vider');
			onJson('Tout vider');
		});
		// Matchs : case = à récupérer, clic sur la ligne = match affiché
		$('pp-events').addEventListener('change', e => {
			if (e.target.id === 'pp-pick-all') {
				for (const k of eventKeys()) state.picks[k] = e.target.checked;
			} else if (e.target.dataset.pick) {
				state.picks[e.target.dataset.pick] = e.target.checked;
			} else return;
			log('Matchs cochés', { keys: pickedKeys() });
			save();
			renderEvents();
			renderFetchButton();
		});
		$('pp-events').addEventListener('click', e => {
			const row = e.target.closest('tr[data-key]');
			if (!row || e.target.closest('input') || row.dataset.key === state.eventKey) return;
			state.eventKey = row.dataset.key;
			log('Match choisi', { key: state.eventKey });
			save();
			render();
		});
		$('pp-env').value = state.env;
		$('pp-env').addEventListener('change', e => { state.env = e.target.value; log('Instance', { env: state.env }); save(); checkConn(); checkCotorico(); });
		$('pp-sites').addEventListener('change', e => {
			const site = e.target.dataset.site;
			if (!site) return;
			state.sites = SITES.filter(s => (s === site ? e.target.checked : state.sites.includes(s)));
			log('Sites', { sites: state.sites });
			save();
			renderFetchButton();
		});
		$('pp-fetch').addEventListener('click', fetchSelected);
		for (const [id, key] of [['pp-mode-simple', 'simple'], ['pp-mode-combo', 'combo']]) {
			$(id).checked = !!state[key];
			$(id).addEventListener('change', e => { state[key] = e.target.checked; log('Mode', { simple: state.simple, combo: state.combo }); save(); renderFetchButton(); });
		}
		$('pp-partitions').addEventListener('change', e => {
			if (e.target.id === 'pp-only-valid') { state.onlyValid = e.target.checked; log('Filtre partitions jouables', { on: state.onlyValid }); save(); render(); }
		});
		$('pp-debug-btn').addEventListener('click', toggleDebug);
		$('pp-debug-dl').addEventListener('click', downloadDebug);
		$('pp-debug-clear').addEventListener('click', () => {
			if (!confirm('Vider l\'historique des actions ?')) return;
			journal = [];
			log('Historique vidé');
		});
		// Retour d'une connexion faite dans un autre onglet
		window.addEventListener('focus', () => { if (state.conn.status !== 'ok') checkConn(); if (state.cotorico.status !== 'ok') checkCotorico(); });
	}

	let initialized = false;
	async function init() {
		if (initialized) return;   // une seule fois (écouteurs, journal)
		initialized = true;
		load();
		loadJournal();
		log('Ouverture', { version: window.CURRENT_VERSION || null, url: location.href, env: state.env });
		bind();
		renderSites();
		renderDebug();
		// « Ouvrir avec… » de l'extension : export dans le presse-papier
		const params = new URLSearchParams(location.search);
		let source = 'ouverture (données gardées)';
		if (params.get('autopaste') === '1') {
			try {
				const text = await navigator.clipboard.readText();
				if (text) { JSON.parse(text); $('pp-json').value = text; source = 'collage automatique (Ouvrir avec…)'; }
			} catch (error) { log('Collage automatique impossible', { error: error.message }); }
			params.delete('autopaste');
			history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
		}
		onJson(source);
		checkConn();
		checkCotorico();
	}

	// Fonctions pures exposées pour les tests (node)
	if (typeof module !== 'undefined') {
		module.exports = { parseExport, buildPartitions, coverOptions, cover, evaluate };
	} else {
		document.addEventListener('DOMContentLoaded', init);
	}
})();
