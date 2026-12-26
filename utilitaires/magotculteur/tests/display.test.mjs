// Noms affichés (`npm test`) : événement d'un tournoi (golf) et d'un match.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { eng } from './helpers.mjs';

it('tournoi (golf) : nom du tournoi, pas ses participants mis bout à bout', () => {
  const golf = { nom_event: 'Open de Maurice', type: 'competition', opponents: { 1: 'Casey Jarvis', 2: 'Jayden Trey Schaper', 3: 'Antoine Rozner' } };
  assert.equal(eng.eventDisplayName('Open de Maurice_2026-12-10T02:00', golf), 'Open de Maurice');
});

it('match : équipes avec « vs »', () => {
  const match = { nom_event: 'PSG vs OM', type: 'match', opponents: { 1: 'PSG', 2: 'OM' } };
  assert.equal(eng.eventDisplayName('Foot_PSG vs OM_2026-12-10T20:45', match), 'PSG vs OM');
});

it('résultat : tournoi suivi du golfeur parié (Back et Lay du même golfeur : une fois), match inchangé', () => {
  const golf = { nom_event: 'Open de Maurice', type: 'competition', opponents: { 1: 'Casey Jarvis', 2: 'Jayden Trey Schaper' } };
  const match = { nom_event: 'PSG vs OM', type: 'match', opponents: { 1: 'PSG', 2: 'OM' } };
  const bets = [
    { legs: [{ eventKey: 'g', outcomeName: 'Casey Jarvis' }] },
    { legs: [{ eventKey: 'g', outcomeName: 'Casey Jarvis' }, { eventKey: 'm', outcomeName: '1' }] },
  ];
  assert.equal(eng.resultEventLabel('g', golf, bets), 'Open de Maurice — Casey Jarvis');
  assert.equal(eng.resultEventLabel('m', match, bets), 'PSG vs OM');
  assert.equal(eng.resultEventLabel('g', golf, []), 'Open de Maurice');
});

it('buteurs : match suivi du joueur parié, pas des issues des autres marchés', () => {
  const match = { nom_event: 'PSG vs OM', type: 'event', opponents: { 1: 'PSG', 2: 'OM' } };
  const bets = [
    { legs: [{ eventKey: 'm', marketName: 'Buteur', outcomeName: 'Ousmane Dembélé' }] },
    { legs: [{ eventKey: 'm', marketName: 'Buteur', outcomeName: 'Ousmane Dembélé' }, { eventKey: 'm', marketName: '1X2', outcomeName: '1' }] },
  ];
  assert.equal(eng.resultEventLabel('m', match, bets), 'PSG vs OM — Ousmane Dembélé');
  assert.equal(eng.resultEventLabel('m', match, [{ legs: [{ eventKey: 'm', marketName: '1X2', outcomeName: '1' }] }]), 'PSG vs OM');
});

it('buteurs : risque du remplaçant rappelé tant que les compositions ne sont pas sorties', () => {
  const leg = (outcomeName, marketName = 'Buteur') => [{ legs: [{ eventKey: 'm', marketName, outcomeName }] }];
  assert.deepEqual(eng.substituteRisk({ m: { compositions: false } }, [...leg('A. Joueur'), ...leg('A. Joueur')]), ['A. Joueur']);
  assert.deepEqual(eng.substituteRisk({ m: {} }, leg('A. Joueur', 'Premier Buteur')), ['A. Joueur'], 'compositions inconnues');
  assert.deepEqual(eng.substituteRisk({ m: { compositions: true } }, leg('A. Joueur')), []);
  assert.deepEqual(eng.substituteRisk({ m: {} }, leg('Aucun buteur', 'Premier Buteur')), []);
  assert.deepEqual(eng.substituteRisk({ m: {} }, leg('1', '1X2')), []);
});
