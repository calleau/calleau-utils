// Tests du moteur (`npm test`) : pour chaque scénario (tests/scenarios.mjs), des invariants qui
// doivent toujours tenir, puis la comparaison à l'instantané figé (tests/snapshots/).
// Un changement voulu des résultats : `npm run test:update`, puis vérifier le diff.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { eng, signature, simultOutcomes, seqOutcomes, cashOut, close } from './helpers.mjs';
import { scenarios } from './scenarios.mjs';
import { snapshotOf, readSnapshot } from './snapshot.mjs';

const isLay = b => b.legs.some(l => l.betType === 'Lay');
const exchangeOdds = (data, b) => eng.isExchange(data[b.legs[0].eventKey]?.markets?.[b.legs[0].marketName]?.[b.legs[0].outcomeName]?.[b.site]);

// Sites obligatoires (comme getObligatorySites) : Freebet, priorité 1 ; Cash, mission obligatoire.
const obligatorySites = o => Object.entries(o.sites)
  .filter(([, c]) => o.betType === 'fb' ? c.freebetPriority === 1 && c.freebetAmount > 0 : c.missions.some(m => m.importance === 'obligatoire'))
  .map(([s]) => s);

// Vérifie `check(r)` sur chaque résultat ; en cas d'échec, cite le premier résultat fautif.
function every(results, what, check) {
  for (const r of results) {
    const msg = check(r);
    if (msg) assert.fail(`${what} : ${msg}\n  résultat : ${signature(r)}`);
  }
}

for (const s of scenarios) {
  describe(`${s.name} — ${s.doc}`, () => {
    let fx, o, results, oblig;
    before(() => {
      ({ fx, o } = s.build());
      results = eng.compute(fx.data, o);
      oblig = obligatorySites(o);
    });

    it('produit des résultats', () => assert.ok(results.length > 0, 'aucun résultat'));

    it('mises, profits et taux valides', () => every(results, 'valeurs', r =>
      r.bets.some(b => !(b.stake > 0) || !isFinite(b.stake)) ? 'mise nulle, négative ou infinie'
        : !isFinite(r.profit) || !isFinite(r.rate) ? 'profit ou taux non fini' : null));

    it('placement : uni-site = un site, multi-sites = deux ou plus', () => every(results, 'placement', r => {
      const n = new Set(r.bets.map(b => b.site)).size;
      return r.placement === 'uni' && n !== 1 ? `uni-site sur ${n} sites`
        : r.placement === 'multi' && n < 2 ? 'multi-sites sur un seul site' : null;
    }));

    it('aucun combiné sur un exchange', () => every(results, 'exchange', r =>
      r.bets.some(b => b.legs.length > 1 && exchangeOdds(fx.data, b)) ? 'combiné placé sur un exchange' : null));

    it('un Lay ne sert qu\'à couvrir', () => {
      if (!oblig.length) return;
      every(results, 'Lay', r => r.bets.some(b => isLay(b) && b.role === 'principal') ? 'Lay principal' : null);
    });

    it('missions obligatoires remplies', () => {
      for (const [siteName, cfg] of Object.entries(o.sites)) for (const m of cfg.missions) {
        if (m.importance !== 'obligatoire') continue;
        every(results, `mission ${m.id} de ${siteName}`, r => {
          if (!r.satisfiedMissions.includes(m.id)) return 'absente de satisfiedMissions';
          const ok = r.bets.some(b => b.site === siteName && b.betType === 'cash' && !isLay(b)
            && b.legs.length >= (m.nbCombinesMin || 1) && !(m.coteMin > 0 && b.odds < m.coteMin)
            && (m.montantMode !== 'mise_min' || b.stake >= m.montant - 1e-6));
          return ok ? null : 'aucun pari ne la remplit';
        });
      }
    });

    it('cotes min. / max. sur les sites obligatoires (hors Lay)', () => every(results, 'cotes', r => {
      for (const b of r.bets) {
        if (isLay(b) || (oblig.length && !oblig.includes(b.site))) continue;
        if (r.timing === 'seq' && b.role === 'cover' && b.site !== r.bets.find(x => x.role === 'principal').site) continue;
        if (o.coteMin > 0 && b.odds < o.coteMin - 1e-9) return `cote ${b.odds} < cote min. ${o.coteMin}`;
        if ((o.coteMax ?? 0) > 0 && b.odds > o.coteMax + 1e-9) return `cote ${b.odds} > cote max. ${o.coteMax}`;
        if (o.coteMinParSelection > 0 && b.legs.length > 1 && b.role === 'principal') {
          for (const l of b.legs) {
            const g = eng.getBackOddsGross(fx.data[l.eventKey].markets[l.marketName][l.outcomeName][b.site]);
            if (g < o.coteMinParSelection) return `sélection à ${g} < cote min. par sélection ${o.coteMinParSelection}`;
          }
        }
      }
      return null;
    }));

    it('freebets en priorité 1 joués en entier (98 % au moins)', () => {
      if (o.betType !== 'fb') return;
      every(results, 'freebet', r => {
        for (const sname of oblig) {
          const used = r.bets.filter(b => b.site === sname && b.betType === 'fb').reduce((x, b) => x + b.stake, 0);
          if (used < o.sites[sname].freebetAmount * 0.98) return `${sname} : ${used.toFixed(2)} € joués sur ${o.sites[sname].freebetAmount} €`;
        }
        return null;
      });
    });

    it('boost : un seul pari boosté, sur le site du boost', () => {
      if (!(o.boostPct > 0)) return;
      every(results, 'boost', r => {
        const bs = r.bets.filter(b => b.boosted);
        return bs.length !== 1 ? `${bs.length} paris boostés` : bs[0].site !== o.boostSite ? `boost sur ${bs[0].site}`
          : r.profitNoBoost === undefined ? 'profit sans boost absent' : null;
      });
    });

    it('séquentiel : matchs distincts dans l\'ordre, couvertures selon le placement', () => every(results.filter(r => r.timing === 'seq'), 'séquentiel', r => {
      const p = r.bets.find(b => b.role === 'principal');
      const times = p.legs.map(l => new Date(fx.data[l.eventKey].dateTime).getTime());
      if (new Set(p.legs.map(l => l.eventKey)).size !== p.legs.length) return 'match répété';
      if (times.some((t, i) => i > 0 && !(t > times[i - 1]))) return 'matchs hors de l\'ordre chronologique';
      const covers = r.bets.filter(b => b.role === 'cover');
      if (r.placement === 'uni' && covers.some(b => b.site !== p.site)) return 'uni-site avec une couverture ailleurs';
      if (r.placement === 'multi' && covers.some(b => b.site === p.site)) return 'multi-sites avec une couverture sur le site du combiné';
      return null;
    }));

    it('résultat de chaque issue conforme à l\'objectif, profit = pire cas', () => {
      const obj = o.betType === 'fb' ? 'egal' : o.cashObjective === 'miser' ? 'egal' : o.cashObjective;
      every(results, 'issues', r => {
        const scale = Math.max(1, r.bets.reduce((x, b) => x + cashOut(b) + b.stake, 0));
        const zero = v => Math.abs(v) <= 1e-6 * scale + 1e-6;
        if (r.timing === 'simult') {
          const oc = simultOutcomes(fx.data, r);
          const nets = oc.map(x => x.net);
          if (!close(Math.min(...nets), r.profit)) return `profit ${r.profit} ≠ pire issue ${Math.min(...nets)}`;
          const both = oc.some(x => x.bet.role === 'principal') && oc.some(x => x.bet.role === 'cover');
          if (obj === 'egal' || !both) return close(Math.max(...nets), Math.min(...nets)) ? null : `issues inégales (${Math.min(...nets)} … ${Math.max(...nets)})`;
          const fixed = oc.filter(x => x.bet.role === (obj === 'gagner' ? 'cover' : 'principal'));
          return fixed.every(x => zero(x.net)) ? null : `« ${obj} » : un pari ${obj === 'gagner' ? 'de couverture' : 'principal'} gagnant donne ${fixed.find(x => !zero(x.net)).net}`;
        }
        const oc = seqOutcomes(fx.data, r);
        const nets = oc.map(x => x.net);
        if (!close(Math.min(...nets), r.profit)) return `profit ${r.profit} ≠ pire déroulement ${Math.min(...nets)}`;
        if (obj === 'egal') return close(Math.max(...nets), Math.min(...nets)) ? null : `déroulements inégaux (${Math.min(...nets)} … ${Math.max(...nets)})`;
        if (obj === 'gagner') return oc.filter(x => x.step !== 'combiné').every(x => zero(x.net)) ? null : 'une couverture gagnante ne donne pas 0 €';
        return zero(oc.find(x => x.step === 'combiné').net) ? null : 'le combiné gagnant ne donne pas 0 €';
      });
    });

    // Mission garantie / ou remboursé (v7.19.0) : missions obligatoires « Gagner » / « Perdre ».
    const covMissions = () => o.betType !== 'cash' ? [] : Object.entries(o.sites).flatMap(([site, c]) =>
      c.missions.filter(m => m.importance === 'obligatoire' && (m.objectif === 'gagner' || m.objectif === 'perdre')).map(m => ({ site, m })));
    const meets = (b, site, m) => b.site === site && b.betType === 'cash' && !isLay(b)
      && b.legs.length >= (m.nbCombinesMin || 1) && !(m.coteMin > 0 && b.odds < m.coteMin)
      && (m.montantMode !== 'mise_min' || b.stake >= m.montant - 1e-6);

    it('mission garantie / ou remboursé : étiquette conforme aux issues', () => {
      const ms = covMissions();
      every(results, 'mission garantie', r => {
        if (!ms.length) return r.missionGuaranteed === undefined ? null : 'étiquette sans mission Gagner / Perdre';
        if (typeof r.missionGuaranteed !== 'boolean') return 'étiquette absente';
        const oc = r.timing === 'simult' ? simultOutcomes(fx.data, r) : seqOutcomes(fx.data, r);
        // Ou remboursé : la mission n'est pas validée sur une issue, remboursée (0 €).
        if (!r.missionGuaranteed) {
          const scale = Math.max(1, r.bets.reduce((x, b) => x + cashOut(b), 0));
          return oc.some(x => Math.abs(x.net) <= 1e-6 * scale) ? null : 'ou remboursé sans issue à 0 €';
        }
        if (r.timing !== 'simult') return null;
        // Garantie (simultané) : sur chaque issue, Gagner = un pari gagnant remplit la mission,
        // Perdre = un pari perdant la remplit.
        for (const x of oc) for (const { site, m } of ms) {
          const pool = m.objectif === 'gagner' ? x.bets : r.bets.filter(b => !x.bets.includes(b));
          if (!pool.some(b => meets(b, site, m))) return `garantie, mais mission ${m.id} non validée si ${x.bet.legs.map(l => l.outcomeName).join('*')} gagne`;
        }
        return null;
      });
    });

    // Issues max. par site (v7.24.0) : un résultat « ou remboursé » n'a pas plus d'issues dont un
    // pari remplit une mission Gagner / Perdre du site que le maximum.
    const issueKey = b => b.legs.map(l => `${l.eventKey}|${l.marketName}|${l.outcomeName}|${l.betType}`).join('*');
    const missionIssues = r => {
      const per = {};
      for (const { site, m } of covMissions()) for (const b of r.bets) if (meets(b, site, m)) (per[site] ||= new Set()).add(issueKey(b));
      return Math.max(0, ...Object.values(per).map(x => x.size));
    };
    it('issues max. par site (ou remboursé)', () => {
      const max = o.maxMissionIssuesPerSite ?? 0;
      if (!(max > 0)) return;
      every(results, 'issues max.', r => r.missionGuaranteed === false && missionIssues(r) > max ? `${missionIssues(r)} issues à la mission sur un site (max. ${max})` : null);
    });

    // Mises minimales par site (v7.24.0) : tout pari placé sur le site, principal ou couverture.
    it('mises minimales par site', () => {
      if (!o.minStakes) return;
      every(results, 'mise min.', r => {
        const b = r.bets.find(x => x.stake < (o.minStakes[x.site] ?? 0) - 1e-6);
        return b ? `${b.site} : ${b.stake.toFixed(2)} € < ${o.minStakes[b.site]} €` : null;
      });
    });

    if (s.name === 'cash-issues-max') {
      it('issues max. : sans la limite, des résultats ont deux issues à la mission sur Betclic', () => {
        const free = eng.compute(fx.data, { ...o, maxMissionIssuesPerSite: 0 });
        assert.ok(free.some(r => missionIssues(r) > 1), 'scénario sans effet');
        assert.ok(results.length < free.length, `${results.length} résultats avec la limite, ${free.length} sans`);
      });
    }
    if (s.name === 'cash-mise-min-site' || s.name === 'fb-mise-min-site') {
      it('mise min. : sans elle, des paris PIWIx sous 7 €', () => {
        const free = eng.compute(fx.data, { ...o, minStakes: undefined });
        assert.ok(free.some(r => r.bets.some(b => b.site === 'PIWIx' && b.stake < 7 - 1e-6)), 'scénario sans effet');
      });
      it('mise min. : impossible en mise totale si un pari PIWIx est en dessous', () => {
        const tot = eng.compute(fx.data, { ...o, amountMode: 'mise_totale', amount: 10 });
        every(tot, 'mise totale', r => r.bets.some(b => b.site === 'PIWIx' && b.stake < 7 - 1e-6) ? 'pari PIWIx sous 7 €' : null);
      });
    }

    if (s.name === 'cash-gagner' || s.name === 'cash-perdre') {
      it('mission garantie / ou remboursé : chaque case ne garde que sa catégorie', () => {
        assert.ok(results.some(r => r.missionGuaranteed) && results.some(r => r.missionGuaranteed === false), 'une seule catégorie');
        for (const g of [true, false]) {
          const only = eng.compute(fx.data, { ...o, allowMissionGuaranteed: g, allowMissionConditional: !g });
          assert.deepEqual(only.map(signature).sort(), results.filter(r => r.missionGuaranteed === g).map(signature).sort());
        }
      });
    }

    if (s.name === 'cash-miser') {
      it('calcul en 3 parts (workers) = calcul complet', () => {
        const parts = [0, 1, 2].flatMap(index => eng.compute(fx.data, o, undefined, { index, count: 3 }));
        assert.deepEqual(parts.map(signature).sort(), results.map(signature).sort());
      });
    }

    // Exemple du 29/11/2026 (v7.20.0) : PSG / Nul / Arsenal, Betclic 2,05 / 2,6 / 3,06,
    // Unibet 2,06 / 2,6 / 3,02, PIWIx 2,4 / 2,8 / 3,08 (3 %).
    if (s.name === 'cash-deux-missions') {
      it('missions sur deux sites : Betclic sur le Nul, Unibet sur Arsenal', () => {
        // Avant v7.20.0 : aucun résultat (Arsenal toujours placé sur Betclic, mieux coté).
        const best = results[0];
        const on = (site, issue) => best.bets.some(b => b.site === site && b.role === 'principal' && b.legs[0].outcomeName === issue);
        assert.ok(on('Betclic', 'X') && on('Unibet', '2'), `meilleur résultat : ${signature(best)}`);
        assert.ok(best.profit > -3.6 && best.profit < -3.58, `profit ${best.profit}`);
      });
    }
    if (s.name === 'cash-complement') {
      it('complément : Betclic Nul au minimum (5 €), le reste sur PIWIx', () => {
        const best = results[0];
        const nul = best.bets.filter(b => b.legs[0].outcomeName === 'X');
        assert.deepEqual(nul.map(b => b.site), ['Betclic', 'PIWIx'], signature(best));
        assert.ok(close(nul[0].stake, 5), `mise Betclic ${nul[0].stake}`);
        // Sans complément : -3,60 € (Betclic Nul × 5,88 €).
        assert.ok(best.profit > -3.53 && best.profit < -3.51, `profit ${best.profit}`);
      });
    }

    // Exemple du 05/12/2026 (v7.22.0) : Betclic seul, cote min. 2, mise min. 5 €. Les nuls (22 et
    // 31,9) remplissent la mission : avant, toujours principaux, donc à 5 € au moins, d'où une
    // perte égale de -31,77 € pour 191 € misés.
    if (s.name === 'cash-ou-rembourse') {
      it('ou remboursé : nuls en couverture qui rembourse, perte divisée par 9', () => {
        const odds = r => r.bets.map(b => b.odds).sort((a, b) => a - b).join(' ');
        const same = results.filter(r => odds(r) === '2.28 2.62 3.31 22 31.9');
        const g = same.find(r => r.missionGuaranteed), c = same.find(r => r.missionGuaranteed === false);
        assert.ok(g && c, 'garanti et ou remboursé attendus pour Perpignan X / 2 + Perpignan 1 × Castres 1 / X / 2');
        assert.ok(close(g.profit, -31.7713), `garanti : ${g.profit}`);
        // calc-couverture du 05/12/2026 : -3,59 € (mises arrondies au centime).
        assert.ok(close(c.profit, -3.5709), `ou remboursé : ${c.profit}`);
        for (const b of c.bets) {
          const nul = b.odds >= 22;
          assert.equal(b.role, nul ? 'cover' : 'principal', signature(c));
          assert.ok(nul ? b.stake < 1 : b.stake >= 5 - 1e-6, signature(c));
        }
        assert.ok(results[0].missionGuaranteed === false && results[0].profit > -3.3, `meilleur : ${signature(results[0])}`);
      });
    }

    it('identique à l\'instantané', () => {
      const snap = readSnapshot(s.name);
      assert.ok(snap, `pas d'instantané : lancer « npm run test:update -- ${s.name} »`);
      const cur = snapshotOf(results);
      assert.deepEqual({ count: cur.count, top: cur.top }, { count: snap.count, top: snap.top },
        'résultats différents de l\'instantané (changement voulu : npm run test:update)');
      assert.equal(cur.hash, snap.hash, 'mêmes 10 meilleurs, mais d\'autres résultats ont changé (changement voulu : npm run test:update)');
    });
  });
}
