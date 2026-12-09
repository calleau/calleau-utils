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
