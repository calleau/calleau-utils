# Architecture — Pari perso BTTS

Outil pour la promo bet365 **« miser 10 € en paris personnalisés »**, en une ou plusieurs fois, chaque pari ayant **au moins 3 sélections** et une **cote d'au moins 2**.

Méthode : chaque pari contient « Équipe 1 Plus de 0,5 » + « Équipe 2 Plus de 0,5 » (= BTTS Oui), plus une 3ᵉ sélection. En jouant toutes les issues d'un même marché comme 3ᵉ sélection (ex. BTTS & +4,5 buts et BTTS & -4,5 buts), les paris forment un **Back de BTTS Oui** à une cote équivalente, couvert ailleurs par **BTTS Non** (Lay de BTTS Oui sur PIWIx, ou Back de BTTS Non).

Version actuelle : voir [`versions.js`](versions.js) (`CURRENT_VERSION`).

## Utilisation

1. Sur bet365, ouvrir l'onglet **« Pari personnalisé »** du match, mettre les deux « Plus de 0,5 » dans le ticket, déplier les marchés utiles (« Afficher plus »), puis extraire avec l'extension Betxtractor (≥ 7.4.50 : marchés « BTTS & … » au format du Tableau).
2. Dans le Tableau de l'extension : **« Ouvrir avec… » → Pari perso BTTS**. L'export passe par le presse-papier (`?autopaste=1`, comme le Magotculteur) ; sinon le coller.
3. **Se connecter** à Betxtractor-3000 (lien « Se connecter » : connexion du hub calleau.org, retour sur la page). Sans connexion, le bouton « Récupérer » reste inactif.
4. Cocher les sites, puis **« Récupérer »** : Betxtractor-3000 retrouve le match chez chacun et renvoie BTTS, total de buts, et pour PIWIx les Over/Under et « Match Odds and Both teams to Score » (back et lay).
5. La meilleure partition est mise en avant : paris bet365 à placer (mises au centime, total = mise bet365) et couverture.

Paramètres, JSON, sites cochés et cotes récupérées sont gardés dans le navigateur (`localStorage`, clé `pari-perso-btts:v1`) : la connexion (aller-retour sur auth.calleau.org) ne perd rien.

## Données lues

Export du Tableau de l'extension (`{ "<match>_<date>": { nom_event, dateTime, competition, sport, opponents, markets } }`), ou fichier de Betxtractor-3000 (`{ format: "betx3000-export", tableau }`). Seuls les matchs ayant des cotes **Bet365** dans un marché `BTTS & …` ou `1X2 & BTTS` sont proposés.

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

## Le calcul (`evaluate`, `cover`)

Notations : `T` mise bet365 totale (10 €), `oᵢ` cotes des paris, `c` commission PIWIx (3 %).

- Cote équivalente `S = 1 / Σ 1/oᵢ`, retour si BTTS `R = T·S`, mise de chaque pari `R / oᵢ` (au centime, la dernière complète `T`).
- Couverture de BTTS Non, même résultat dans les deux cas (« BTTS » / « pas BTTS ») :

| Couverture | Mise | Résultat |
|---|---|---|
| Lay de BTTS Oui à `L` (exchange) | `m = R / (L − c)`, responsabilité `m·(L − 1)` | `R − T − m·(L − 1)` |
| Back de BTTS Non à `N` (bookmaker) | `n = R / N` | `R − T − n` |
| Back de BTTS Non à `N` (exchange) | `n = R / (1 + (N − 1)(1 − c))` | `R − T − n` |

La meilleure couverture de chaque partition est gardée ; classement par résultat (ou par cote équivalente tant que rien n'est récupéré). **Le gain de la promo n'est pas compté** : le résultat est le coût de la qualification.

## Récupération (Betxtractor-3000)

| Appel | Rôle |
|---|---|
| `GET /api/me` (cookies) | Connecté ? 200 = oui (e-mail affiché), 401 = non (lien de connexion), 403 = compte sans accès à Betxtractor-3000 |
| `POST /api/match` (cookies) | `{ event: { opponent1, opponent2, datetime, competition, sport, site: "Bet365" }, sites }` → `{ competition, sites: [{ site, ok, error, eventCount }], match: { key, entry, swapped }, candidates }` |

- Instance : Betxtractor-3000 (production) ou UAT (`?betx=uat`), avec la connexion du hub correspondante (auth.calleau.org / uat.auth.calleau.org).
- Betxtractor-3000 ≥ 0.55.0 accepte les appels de `https://utils.calleau.org` avec la session (variable `WEB_ORIGINS`) ; en local (`localhost`), les cookies du hub ne sont pas envoyés : la récupération ne marche que sur utils.calleau.org.
- Les cotes récupérées sont fusionnées avec celles de bet365 (`mergedMarkets`) ; opposants inversés chez un site (`swapped`) : issues 1 / 2 du `1X2 & BTTS` échangées.
- Mode **Combo** (paris perso des autres sites, Betclic MyCombi) : prévu, bouton inactif.

## Toutes les cotes (v1.1.0)

Tableau de toutes les cotes du match, une colonne par site : **bet365 en premier** (cotes des paris personnalisés, sélections du ticket comprises), puis les sites récupérés dans l'ordre de la liste (Betclic, Unibet, Winamax, PMU, Betify, PIWIx). Un groupe de lignes par marché : `1X2 & BTTS`, les paris perso `BTTS & …` dans l'ordre de l'export, `BTTS`, puis les autres (Total buts…). Exchange : `B` = Back, `L` = Lay. Affiché dès qu'un export bet365 est chargé, même sans récupération. Avant la v1.1.0 : « Cotes des autres sites », sans bet365 et limité à BTTS, 1X2 & BTTS et Total buts.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Page (paramètres, import, récupération, résultats) |
| `pari-perso-btts.js` | Lecture de l'export, partitions, couverture, connexion et récupération, rendu ; fonctions pures exportées pour node (`module.exports`) |
| `pari-perso-btts.css` | Styles propres (préfixe `pp-`), couleurs des sites de `theme.css` |
| `versions.js` | Version (widget des versions) |
