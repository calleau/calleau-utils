# Architecture — Pari perso BTTS

Outil pour la promo bet365 **« miser 10 € en paris personnalisés »**, en une ou plusieurs fois, chaque pari ayant **au moins 3 sélections** et une **cote d'au moins 2**.

Méthode : chaque pari contient « Équipe 1 Plus de 0,5 » + « Équipe 2 Plus de 0,5 » (= BTTS Oui), plus une 3ᵉ sélection. En jouant toutes les issues d'un même marché comme 3ᵉ sélection (ex. BTTS & +4,5 buts et BTTS & -4,5 buts), les paris forment un **Back de BTTS Oui** à une cote équivalente, couvert ailleurs par **BTTS Non** (Lay de BTTS Oui sur PIWIx, ou Back de BTTS Non).

Version actuelle : voir [`versions.js`](versions.js) (`CURRENT_VERSION`).

## Utilisation

1. Sur bet365, ouvrir l'onglet **« Pari personnalisé »** du match, mettre les deux « Plus de 0,5 » dans le ticket, déplier les marchés utiles (« Afficher plus »), puis extraire avec l'extension Betxtractor (≥ 7.4.50 : marchés « BTTS & … » au format du Tableau).
2. Dans le Tableau de l'extension : **« Ouvrir avec… » → Pari perso BTTS**. L'export passe par le presse-papier (`?autopaste=1`, comme le Magotculteur) ; sinon le coller.
3. **Se connecter** à Betxtractor-3000 (lien « Se connecter » : connexion du hub calleau.org, retour sur la page). Sans connexion, le bouton « Récupérer » reste inactif.
4. Dans le tableau **Matchs** (v1.5.0), cocher les matchs à récupérer (tous par défaut, sauf ceux déjà commencés) ; cliquer une ligne affiche ce match.
5. Cocher les sites et ce qu'il faut récupérer — **« Marchés simples »**, **« Combo »**, ou les deux (cases indépendantes, v1.2.0) — puis **« Récupérer »** : Betxtractor-3000 retrouve le match chez chacun et renvoie, en marchés simples, BTTS, total de buts, et pour PIWIx les Over/Under et « Match Odds and Both teams to Score » (back et lay) ; en combo, les paris sur mesure « BTTS Oui + 2ᵉ sélection » de Betclic (MyCombi) et Unibet (MyBet).
6. La meilleure partition est mise en avant : paris bet365 à placer (mises au centime, total = mise bet365) et couverture.

Paramètres, JSON, sites cochés et cotes récupérées sont gardés dans le navigateur (`localStorage`, clé `pari-perso-btts:v1`) : la connexion (aller-retour sur auth.calleau.org) ne perd rien.

## Données lues

Export du Tableau de l'extension (`{ "<match>_<date>": { nom_event, dateTime, competition, sport, opponents, markets } }`), ou fichier de Betxtractor-3000 (`{ format: "betx3000-export", tableau }`). Seuls les matchs ayant des cotes **Bet365** dans un marché `BTTS & …` ou `1X2 & BTTS` sont proposés.

## Plusieurs matchs (v1.5.0)

Tableau **Matchs** (`renderEvents`, à la place de la liste déroulante), trié par coup d'envoi : case à cocher (à récupérer), match et compétition, coup d'envoi (« commencé » si passé), état de la récupération (✓ trouvé / ✗ introuvable, heure), meilleure option (partition, cote équivalente) et son résultat. On compare donc les matchs d'un coup d'œil ; la ligne cliquée est le match affiché en dessous.

- Cases : choix gardés par match (`picks`, dans `pari-perso-btts:v1`) ; sans choix, un match est coché s'il n'a pas commencé (`isStarted`) ; case d'en-tête = tout cocher / décocher. Choix des matchs absents des nouvelles données oubliés.
- **« Récupérer (n matchs) »** (`fetchSelected`) : `POST /api/match` pour chaque match coché, **l'un après l'autre** (pas en parallèle, pour ne pas multiplier les requêtes de Betxtractor-3000 vers les sites), avec la progression « 2/3 : <match> » ; chaque match récupéré est envoyé à Cotorico comme avant. Session perdue (401) : arrêt. Bilan : « n/m match(s) récupéré(s), k trouvé(s) », échecs nommés.
- Match introuvable alors qu'il avait déjà commencé à la récupération : le message le dit (les sites ne proposent plus un match commencé ; export bet365 périmé ?).
- Au chargement de nouvelles données, le match affiché est le premier non commencé.

## Partitions de BTTS Oui (`buildPartitions`)

Ensembles de paris perso bet365 dont une et une seule issue gagne quand les deux équipes marquent :

| Partition | Exemple |
|---|---|
| `+x` / `-x` d'une même ligne | `BTTS & Total buts` +4,5 / -4,5, `BTTS & Total tirs cadrés` ±11,5 |
| `Oui` / `Non` | `BTTS & BTTS MT1` |
| `a-b buts - Oui` / `- Non` | `BTTS & Nombre de buts` 1-4 buts |
| `1` / `X` / `2` | `BTTS & 1X2 MT1`, `BTTS & Le plus de tirs cadrés` |
| `MT1` / `MT2` / `Égalité` | `BTTS & Mi-temps avec le plus de buts` |
| `1 & Oui` / `X & Oui` / `2 & Oui` | `1X2 & BTTS` |
| double chance + issue restante | `BTTS & DC` 1X + `1X2 & BTTS` 2 & Oui |

Une partition n'est retenue (filtre par défaut) que si **chacun** de ses paris atteint la cote minimale (2).

## Le calcul (`evaluate`, `scoreAssignment`, `cover`)

Notations : `T` mise bet365 totale (10 €), `oᵢ` cotes des paris, `c` commission PIWIx (3 %).

Chaque issue d'une partition peut se jouer chez bet365 (pari perso, cote ≥ cote min.) ou, depuis la v1.2.0, en **combo** chez Betclic / Unibet (cote récupérée) : toutes les répartitions sont essayées (`assignments`, au plus 3 issues × 3 sites), avec au moins une issue chez bet365 (la promo), et la meilleure est gardée.

- Les paris bet365 font la mise `T` ; retour si BTTS `R = T / Σ_bet365 1/oᵢ` ; mise de chaque pari `R / oᵢ` (au centime, la dernière mise bet365 complète `T`) ; mise totale `W = R · Σ 1/oᵢ` ; cote équivalente `S = 1 / Σ 1/oᵢ`. Tout chez bet365 : `W = T`, `R = T·S`.
- Couverture de BTTS Non, même résultat dans les deux cas (« BTTS » / « pas BTTS ») :

| Couverture | Mise | Résultat |
|---|---|---|
| Lay de BTTS Oui à `L` (exchange) | `m = R / (L − c)`, responsabilité `m·(L − 1)` | `R − W − m·(L − 1)` |
| Back de BTTS Non à `N` (bookmaker) | `n = R / N` | `R − W − n` |
| Back de BTTS Non à `N` (exchange) | `n = R / (1 + (N − 1)(1 − c))` | `R − W − n` |

La meilleure couverture de chaque répartition est gardée ; classement par résultat (sans couverture : `R − W`, le résultat si BTTS). **Le gain de la promo n'est pas compté** : le résultat est le coût de la qualification.

**Combo ailleurs : rarement rentable.** `T` étant fixée chez bet365, jouer une issue ailleurs fait grossir `R`, donc toutes les mises et la couverture : même avec une meilleure cote équivalente, la perte en euros grandit (12/12/2026, PSG – Paris FC : bet365 ±4,5 seul -0,90 € ; bet365 +4,5 + Unibet MyBet -4,5, cote équivalente 1,365 contre 1,351, -2,03 € pour 25,27 € misés). La carte de la meilleure option affiche toujours la meilleure répartition avec un combo (`bestMixed`) pour comparer, ou « Tout chez bet365 » si la meilleure est mixte.

## Récupération (Betxtractor-3000)

| Appel | Rôle |
|---|---|
| `GET /api/me` (cookies) | Connecté ? 200 = oui (e-mail affiché), 401 = non (lien de connexion), 403 = compte sans accès à Betxtractor-3000 |
| `POST /api/match` (cookies) | `{ event: { opponent1, opponent2, datetime, competition, sport, site: "Bet365" }, sites, simple, combos: [{ market, issue }] }` → `{ competition, sites: [{ site, ok, error, eventCount }], match: { key, entry, swapped }, candidates, combos: [{ site, odds: [{ market, issue, odds }], errors, error }] }` (combos : Betxtractor-3000 ≥ 0.56.0) |

- Instance : Betxtractor-3000 (production) ou UAT (`?betx=uat`), avec la connexion du hub correspondante (auth.calleau.org / uat.auth.calleau.org).
- Betxtractor-3000 ≥ 0.55.0 accepte les appels de `https://utils.calleau.org` avec la session (variable `WEB_ORIGINS`) ; en local (`localhost`), les cookies du hub ne sont pas envoyés : la récupération ne marche que sur utils.calleau.org.
- Les cotes récupérées sont fusionnées avec celles de bet365 (`mergedMarkets`) ; opposants inversés chez un site (`swapped`) : issues 1 / 2 du `1X2 & BTTS` échangées.
- **Combos** (v1.2.0) : demandés pour les issues bet365 des marchés `1X2 & BTTS`, `BTTS & 1X2 MT1`, `BTTS & DC`, `BTTS & Total buts` (`comboRequests`) ; rangés dans les mêmes marchés que bet365, colonne du site, marqués `combo` (« ᶜ » dans Toutes les cotes). Le serveur les donne déjà dans le sens du match bet365. Puces « <site> combo ✓ n cote(s), n refus » sous la récupération.

## Toutes les cotes (v1.1.0)

Tableau de toutes les cotes du match, une colonne par site : **bet365 en premier** (cotes des paris personnalisés, sélections du ticket comprises), puis les sites récupérés dans l'ordre de la liste (Betclic, Unibet, Winamax, PMU, Betify, PIWIx). Un groupe de lignes par marché : `1X2 & BTTS`, les paris perso `BTTS & …` dans l'ordre de l'export, `BTTS`, puis les autres (Total buts…). Exchange : `B` = Back, `L` = Lay. Affiché dès qu'un export bet365 est chargé, même sans récupération. Avant la v1.1.0 : « Cotes des autres sites », sans bet365 et limité à BTTS, 1X2 & BTTS et Total buts.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Page (paramètres, import, récupération, résultats) |
| `pari-perso-btts.js` | Lecture de l'export, partitions, couverture, connexion et récupération, rendu ; fonctions pures exportées pour node (`module.exports`) |
| `pari-perso-btts.css` | Styles propres (préfixe `pp-`), couleurs des sites de `theme.css` |
| `versions.js` | Version (widget des versions) |

## Enregistrement dans Cotorico (v1.3.0)

Après chaque « Récupérer » réussi, l'envoi est **automatique**, mais seulement pour un compte **ADMIN de Cotorico** : au chargement (et au retour sur l'onglet, au changement d'instance), `GET <cotorico>/api/pari-perso` avec la session ; tant que la réponse n'est pas 200, rien n'est envoyé ni affiché (compte d'un ami connecté à Betxtractor-3000 seulement). Instance : cotorico.calleau.org, ou uat.cotorico.calleau.org avec Betxtractor-3000 UAT.

`POST <cotorico>/api/pari-perso` (`sendToCotorico`) : `{ key, event (match, cotes de tous les sites fusionnées : bet365, marchés simples, combos), settings (mise, cote min., commission), fetch (instance, compétition, état par site, combos), utility (version, meilleure option : partition, cote équivalente, paris, couverture, résultat) }`. Cotorico enregistre l'envoi (un scan de sa surveillance « Pari perso bet365 ») et fait calculer les meilleures combinaisons par l'API du Magotculteur (mission « Mise totale » et « Paris perso », v7.28.0) ; statistiques dans Cotorico (page Stats, « Pari perso bet365 »).

Sous la récupération : « Cotorico : enregistré, calcul du Magotculteur en cours → voir le scan » (lien vers le scan), ou l'erreur. Indication « · enregistré dans Cotorico » à côté de la connexion quand l'envoi est actif.

## Debug (v1.4.0)

Bouton **« debug »** du pied de page (icône bug, comme le Magotculteur) : affiche le panneau Debug ; l'état est gardé dans le navigateur (`pari-perso-btts:debug`).

**Historique daté des actions** (`log`) : gardé dans le navigateur (`pari-perso-btts:journal`, 500 entrées au plus, les plus anciennes supprimées), même hors mode debug, effaçable (« Vider l'historique »). Le panneau montre les 60 dernières, les plus récentes d'abord.

| Action | Détails |
|---|---|
| Ouverture | version, adresse, instance |
| Collage automatique impossible | erreur (presse-papier refusé, contenu non JSON) |
| Données chargées | source (collage automatique, bouton Coller, saisie, Tout vider, données gardées), taille, matchs lus, erreur ; saisie : une entrée après 0,8 s sans frappe |
| Bouton Coller refusé · Tout vider · Match choisi · Instance · Sites · Mode · Réglage · Filtre partitions jouables | la valeur choisie |
| Connexion Betxtractor-3000 · Accès Cotorico | instance, état, statut HTTP, compte ou raison |
| Récupération lancée / terminée / en échec | match, sites, modes, nombre de combos ; durée, match trouvé, compétition, état par site, combos (cotes, refus), matchs vus si introuvable ; erreur |
| Matchs cochés · Récupération groupée lancée / terminée (v1.5.0) | matchs cochés ; bilan (récupérés, trouvés, échecs) |
| Envoi Cotorico | match, scan créé ou erreur, statut HTTP |
| Meilleure option | quand elle change : partition, cote équivalente, paris (site, issue, cote, mise), couverture, résultat |
| Mode debug · Téléchargement du debug · Historique vidé | — |

**« Télécharger le debug »** : `pari-perso-btts-debug-<date ISO>.json` avec `_meta` (date, version, adresse, navigateur, instances), `settings` (réglages), `connections` (Betxtractor-3000, Cotorico), `data` (texte collé, matchs lus, erreur), `analysis` (match affiché : cotes fusionnées, couvertures, **toutes les partitions évaluées**, meilleure option), `fetched` (récupérations gardées, réponses complètes), `lastExchanges` (dernière demande et réponse complètes à `POST /api/match` et à Cotorico, mémoire seulement : perdues au rechargement), `history` (historique complet).
