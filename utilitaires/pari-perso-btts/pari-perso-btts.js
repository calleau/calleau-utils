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
		prod: { betx: 'https://betxtractor-3000.calleau.org', auth: 'https://auth.calleau.org' },
		uat:  { betx: 'https://uat.betxtractor-3000.calleau.org', auth: 'https://uat.auth.calleau.org' },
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
		sites: [...SITES], fetched: {},
		data: null, conn: { status: 'checking' }, busy: false, onlyValid: true,
	};

	function load() {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
			for (const k of ['stake', 'min', 'com', 'env', 'json', 'eventKey', 'sites', 'fetched', 'onlyValid']) if (saved[k] !== undefined) state[k] = saved[k];
		} catch { /* stockage indisponible : valeurs par défaut */ }
		const env = new URLSearchParams(location.search).get('betx');
		if (env && ENVS[env]) state.env = env;
		if (!ENVS[state.env]) state.env = 'prod';
	}

	function save() {
		try {
			const { stake, min, com, env, json, eventKey, sites, fetched, onlyValid } = state;
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ stake, min, com, env, json, eventKey, sites, fetched, onlyValid }));
		} catch { /* quota, navigation privée */ }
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
	 * Ensembles de paris perso qui couvrent exactement « BTTS Oui » (une seule issue gagne) :
	 * + / - d'une même ligne, Oui / Non, « a-b buts - Oui / Non », 1 / X / 2, MT1 / MT2 / Égalité,
	 * 1X2 & BTTS, double chance + l'issue restante du 1X2 & BTTS.
	 */
	function buildPartitions(entry) {
		const mk = entry.markets || {};
		const out = [];
		const leg = (market, issue) => ({ market, issue, odds: oddsOf(mk, market, issue), label: `${shortMarket(market)} : ${issueLabel(entry, market, issue)}` });
		const add = (label, legs) => { if (legs.length >= 2 && legs.every(l => l.odds)) out.push({ label, legs }); };
		for (const m of Object.keys(mk).filter(isPersoMarket)) {
			const issues = Object.keys(mk[m]).filter(i => oddsOf(mk, m, i));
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
			if (oddsOf(mk, 'BTTS & DC', dc) && oddsOf(mk, '1X2 & BTTS', rest)) {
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
	 * Résultat d'une partition (mise totale T, cote équivalente S, retour R = T·S si BTTS) couverte
	 * pour le même résultat dans les deux cas :
	 *   Lay à L, commission c : mise m = R / (L − c), responsabilité m·(L − 1), résultat R − T − m·(L − 1)
	 *   Back Non à N (bookmaker) : mise n = R / N ; exchange : n = R / (1 + (N − 1)(1 − c)) ; résultat R − T − n
	 */
	function cover(option, R, T, c) {
		if (option.type === 'lay') {
			const stake = R / (option.odds - c);
			const liability = stake * (option.odds - 1);
			return { ...option, stake, liability, cash: liability, profit: R - T - liability };
		}
		const stake = option.exchange ? R / (1 + (option.odds - 1) * (1 - c)) : R / option.odds;
		return { ...option, stake, cash: stake, profit: R - T - stake };
	}

	function evaluate(partition, covers, T, minOdds, c) {
		const S = 1 / partition.legs.reduce((s, l) => s + 1 / l.odds, 0);
		const R = T * S;
		// Mises au centime, la dernière complète le total
		const stakes = partition.legs.map(l => Math.round(R / l.odds * 100) / 100);
		stakes[stakes.length - 1] = Math.round((T - stakes.slice(0, -1).reduce((a, b) => a + b, 0)) * 100) / 100;
		const options = covers.map(o => cover(o, R, T, c)).sort((a, b) => b.profit - a.profit);
		return {
			...partition, S, R, stakes,
			valid: partition.legs.every(l => l.odds >= minOdds),
			best: options[0] || null, options,
		};
	}

	// ── Connexion à Betxtractor-3000 ────────────────────────────────────────

	const env = () => ENVS[state.env];

	async function checkConn() {
		state.conn = { status: 'checking' };
		renderConn();
		try {
			const r = await fetch(`${env().betx}/api/me`, { credentials: 'include' });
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
		renderConn();
	}

	function renderConn() {
		const el = $('pp-conn-status');
		const c = state.conn;
		el.className = 'pp-conn-status' + (c.status === 'ok' ? ' is-ok' : c.status === 'ko' ? ' is-ko' : '');
		el.textContent = c.status === 'checking' ? 'Vérification de la connexion…' : c.status === 'ok' ? `Connecté : ${c.who}` : c.reason;
		const login = $('pp-login');
		login.hidden = !(c.status === 'ko' && c.login);
		const back = new URL(location.href);
		back.searchParams.delete('autopaste');
		if (state.env !== 'prod') back.searchParams.set('betx', state.env); else back.searchParams.delete('betx');
		login.href = `${env().auth}/login?redirect=${encodeURIComponent(back.toString())}`;
		renderFetchButton();
	}

	function renderFetchButton() {
		const ready = state.conn.status === 'ok' && currentEvent() && state.sites.length && !state.busy;
		$('pp-fetch').disabled = !ready;
		$('pp-fetch').title = state.conn.status !== 'ok' ? 'Connecte-toi à Betxtractor-3000 pour récupérer les cotes'
			: !currentEvent() ? 'Charge d\'abord un export bet365' : !state.sites.length ? 'Choisis au moins un site' : '';
	}

	// ── Récupération sur les autres sites ───────────────────────────────────

	function currentEvent() {
		const events = state.data?.events || {};
		return events[state.eventKey] || null;
	}

	async function fetchOthers() {
		const entry = currentEvent();
		if (!entry || state.busy || state.conn.status !== 'ok') return;
		state.busy = true;
		renderFetchButton();
		const started = Date.now();
		const info = $('pp-fetch-info');
		const tick = () => { info.textContent = `Récupération en cours… ${Math.round((Date.now() - started) / 1000)} s`; };
		tick();
		const timer = setInterval(tick, 1000);
		try {
			const r = await fetch(`${env().betx}/api/match`, {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					event: {
						opponent1: entry.opponents?.['1'], opponent2: entry.opponents?.['2'],
						datetime: entry.dateTime, competition: entry.competition, sport: entry.sport, site: SOURCE,
					},
					sites: state.sites,
				}),
			});
			const body = await r.json().catch(() => ({}));
			if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
			state.fetched[state.eventKey] = { at: new Date().toISOString(), env: state.env, result: body };
			info.textContent = `Récupéré en ${Math.round((Date.now() - started) / 1000)} s`;
			save();
		} catch (error) {
			info.textContent = `Échec : ${error.message}`;
			if (/401|connexion/i.test(error.message)) checkConn();
		} finally {
			clearInterval(timer);
			state.busy = false;
			renderFetchButton();
			render();
		}
	}

	/** Cotes du match : bet365 + autres sites récupérés (opposants inversés : 1 ↔ 2 du 1X2 & BTTS). */
	function mergedMarkets(entry) {
		const markets = JSON.parse(JSON.stringify(entry.markets || {}));
		const match = state.fetched[state.eventKey]?.result?.match;
		if (!match?.entry?.markets) return markets;
		const flip = issue => issue.replace(/^([12])(?= & )/, s => (s === '1' ? '2' : '1'));
		for (const [m, issues] of Object.entries(match.entry.markets)) {
			for (const [issue, sites] of Object.entries(issues)) {
				const i = match.swapped && m === '1X2 & BTTS' ? flip(issue) : issue;
				for (const [site, v] of Object.entries(sites)) {
					if (site === SOURCE) continue;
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

	function renderEventPick() {
		const events = state.data?.events || {};
		const keys = Object.keys(events);
		$('pp-event-pick').hidden = keys.length < 2;
		$('pp-event').innerHTML = keys.map(k => `<option value="${esc(k)}" ${k === state.eventKey ? 'selected' : ''}>${esc(events[k].nom_event || k)} · ${esc(dateLabel(events[k].dateTime))}</option>`).join('');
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
		const errors = (r.sites || []).filter(s => s.error).map(s => `<div class="pp-sub">${esc(s.site)} : ${esc(s.error)}</div>`).join('');
		const found = r.match
			? `Match trouvé : <b>${esc(r.match.key)}</b> (${esc(r.competition?.canonical || '')})`
			: `<span class="pp-neg">Match introuvable chez les autres sites</span>${r.candidates?.length ? ` — matchs vus dans la fenêtre : ${esc(r.candidates.join(' ; '))}` : ''}`;
		box.innerHTML = `
			<div>${found} · ${esc(dateLabel(saved.at))}${saved.env !== 'prod' ? ' (UAT)' : ''}</div>
			<div class="pp-site-status">${chips}</div>
			${errors}`;
		box.hidden = false;
	}

	function render() {
		const entry = currentEvent();
		renderEventPick();
		renderFetchResult();
		renderFetchButton();
		const best = $('pp-best'), parts = $('pp-partitions'), others = $('pp-others');
		if (!entry) { best.hidden = parts.hidden = others.hidden = true; return; }

		const T = num(state.stake), minOdds = num(state.min), c = num(state.com) / 100;
		const markets = mergedMarkets(entry);
		const covers = coverOptions(markets);
		const all = buildPartitions(entry).map(p => evaluate(p, covers, T, minOdds, Number.isFinite(c) ? c : 0));
		const score = p => (p.best ? p.best.profit : p.S);
		all.sort((a, b) => (b.valid - a.valid) || (score(b) - score(a)));
		const shown = state.onlyValid ? all.filter(p => p.valid) : all;
		const top = all.find(p => p.valid);

		// Meilleure option
		if (top) {
			const steps = top.legs.map((l, i) => `<li>${siteTag(SOURCE)} pari perso <b>BTTS & ${esc(l.label)}</b> à ${fmt(l.odds)} : mise <b>${eur(top.stakes[i])}</b></li>`);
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
						${top.best ? `<div><div class="metric-label">Résultat (hors promo)</div><div class="metric-value ${top.best.profit >= 0 ? 'pos' : 'neg'}">${signed(top.best.profit)}</div></div>` : ''}
					</div>
					<ol class="pp-steps">${steps.join('')}</ol>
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
				<td><div class="pp-legs">${p.legs.map((l, i) => `<span class="pp-leg">${esc(issueLabel(entry, l.market, l.issue))} <span class="pp-leg-odds ${l.odds < minOdds ? 'pp-leg-low' : ''}">${fmt(l.odds)}</span> · ${eur(p.stakes[i])}</span>`).join('')}</div></td>
				<td class="pp-num">${fmt(p.S, 3)}</td>
				<td class="pp-num">${eur(p.R)}</td>
				<td>${p.best ? `<span class="pp-main">${p.best.type === 'lay' ? 'Lay Oui' : 'Back Non'} ${siteTag(p.best.site)} ${fmt(p.best.odds)}</span><span class="pp-sub">mise ${eur(p.best.stake)}${p.best.type === 'lay' ? ` · resp. ${eur(p.best.liability)}` : ''}</span>` : '–'}</td>
				<td class="pp-num ${p.best ? (p.best.profit >= 0 ? 'pp-pos' : 'pp-neg') : ''}">${p.best ? signed(p.best.profit) : '–'}</td>
			</tr>`).join('');
		parts.innerHTML = `
			<h2 class="pp-section-title">Partitions de BTTS Oui chez bet365</h2>
			<label class="pp-filter"><input type="checkbox" class="check" id="pp-only-valid" ${state.onlyValid ? 'checked' : ''} /> Seulement les partitions dont tous les paris sont à ${fmt(minOdds)} ou plus (${all.filter(p => p.valid).length} sur ${all.length})</label>
			<div class="pp-table-wrap">
				<table class="pp-table">
					<thead><tr><th>Partition</th><th>Paris bet365 (cote · mise)</th><th>Cote éq.</th><th>Retour si BTTS</th><th>Couverture</th><th>Résultat</th></tr></thead>
					<tbody>${rows || '<tr><td colspan="6">Aucune partition</td></tr>'}</tbody>
				</table>
			</div>`;
		parts.hidden = false;

		// Toutes les cotes : bet365 (paris perso) puis les sites récupérés, un groupe de lignes par marché
		const allSites = new Set();
		for (const issues of Object.values(markets)) for (const bySite of Object.values(issues)) for (const s of Object.keys(bySite)) allSites.add(s);
		const sites = [SOURCE, ...SITES.filter(s => allSites.has(s)), ...[...allSites].filter(s => s !== SOURCE && !SITES.includes(s)).sort()]
			.filter(s => allSites.has(s));
		const cell = v => !v ? '–' : typeof v.odds === 'number' ? fmt(v.odds)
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
			<p class="tip">bet365 : cotes des paris personnalisés (sélections du ticket comprises) ; autres sites : cotes simples. Exchange : B = Back, L = Lay.</p>
			<div class="pp-table-wrap">
				<table class="pp-table">
					<thead><tr><th>Issue</th>${sites.map(s => `<th>${siteTag(s)}</th>`).join('')}</tr></thead>
					<tbody>${groups}</tbody>
				</table>
			</div>`;
		others.hidden = !groups;
	}

	// ── Événements ──────────────────────────────────────────────────────────

	function onJson() {
		state.json = $('pp-json').value;
		state.data = parseExport(state.json);
		const err = $('pp-error');
		err.hidden = !state.data.error;
		err.textContent = state.data.error || '';
		const keys = Object.keys(state.data.events);
		if (!keys.includes(state.eventKey)) state.eventKey = keys[0] || null;
		save();
		render();
	}

	function bind() {
		for (const [id, key] of [['pp-stake', 'stake'], ['pp-min', 'min'], ['pp-com', 'com']]) {
			$(id).value = String(state[key]).replace('.', ',');
			$(id).addEventListener('input', () => { state[key] = num($(id).value); save(); render(); });
		}
		$('pp-json').value = state.json;
		$('pp-json').addEventListener('input', onJson);
		$('pp-paste').addEventListener('click', async () => {
			try { $('pp-json').value = await navigator.clipboard.readText(); onJson(); }
			catch { $('pp-json').focus(); }
		});
		$('pp-reset').addEventListener('click', () => {
			$('pp-json').value = '';
			state.fetched = {};
			$('pp-fetch-info').textContent = '';
			onJson();
		});
		$('pp-event').addEventListener('change', e => { state.eventKey = e.target.value; save(); render(); });
		$('pp-env').value = state.env;
		$('pp-env').addEventListener('change', e => { state.env = e.target.value; save(); checkConn(); });
		$('pp-sites').addEventListener('change', e => {
			const site = e.target.dataset.site;
			if (!site) return;
			state.sites = SITES.filter(s => (s === site ? e.target.checked : state.sites.includes(s)));
			save();
			renderFetchButton();
		});
		$('pp-fetch').addEventListener('click', fetchOthers);
		$('pp-partitions').addEventListener('change', e => {
			if (e.target.id === 'pp-only-valid') { state.onlyValid = e.target.checked; save(); render(); }
		});
		// Retour d'une connexion faite dans un autre onglet
		window.addEventListener('focus', () => { if (state.conn.status !== 'ok') checkConn(); });
	}

	async function init() {
		load();
		bind();
		renderSites();
		// « Ouvrir avec… » de l'extension : export dans le presse-papier
		const params = new URLSearchParams(location.search);
		if (params.get('autopaste') === '1') {
			try {
				const text = await navigator.clipboard.readText();
				if (text) { JSON.parse(text); $('pp-json').value = text; }
			} catch { /* refus ou contenu non JSON : saisie manuelle */ }
			params.delete('autopaste');
			history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
		}
		onJson();
		checkConn();
	}

	// Fonctions pures exposées pour les tests (node)
	if (typeof module !== 'undefined') {
		module.exports = { parseExport, buildPartitions, coverOptions, cover, evaluate };
	} else {
		document.addEventListener('DOMContentLoaded', init);
	}
})();
