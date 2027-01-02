# Architecture — Le Magotculteur

Document technique, à jour en v7.36.0 (calcul allégé à résultats identiques, plancher global pour l'API ; v7.35.0 : football : marchés de tirs ; v7.34.0 : buteurs : joueur affiché, risque du remplaçant ; v7.33.1 : liens calc-couverture : ligne « Fixe » sur le pari dont le montant est imposé ; v7.33.0 : borne par répartition avec le montant de chaque pari principal, présélection de l'asym. léger allégée ; v7.32.0 : borne de profit étendue au Freebet ; v7.31.0 : simultané, croisements et répartitions de sites écartés par une borne de profit ; v7.30.0 : 200 meilleurs résultats par combinaison de matchs et par catégorie de mission ; v7.29.0 : basket : Vainqueur & Total points et son MyCombi Betclic ; v7.28.0 : paris perso, règles de couverture, mission « Mise totale » et « Paris perso »). La spécification fonctionnelle est dans `informations.md`, l'API dans `api/README.md`.

## Table des matières

1. [Stack technique](#1-stack-technique)
2. [Structure des fichiers](#2-structure-des-fichiers)
3. [Architecture des modules](#3-architecture-des-modules)
4. [Fonctionnement du calculateur](#4-fonctionnement-du-calculateur)
5. [Flux de données complet](#5-flux-de-données-complet)
6. [Lancer en local](#6-lancer-en-local)

---

## 1. Stack technique

| Outil | Rôle |
|---|---|
| **Vite 6** | Bundler / serveur de développement. Gère le TypeScript, les imports ES, et le bundle Web Worker via le suffixe `?worker`. |
| **TypeScript 5** | Typage statique. `strict: false` pour une migration pragmatique. |
| **Web Workers** | Pool de workers (un par cœur, 8 au plus) : le calcul est réparti entre eux et ne bloque jamais l'interface. |
| **Vanilla JS/DOM** | Pas de framework UI : rendu HTML par template strings, handlers `onclick` exposés via `window.*`. |
| **lz-string** | Compression de l'état transmis par les liens vers couv-seq (`src/links.ts`). |
| **Node.js + esbuild** | API HTTP (`api/`) : le même moteur, bundlé en un fichier, calcul réparti sur des `worker_threads`. Déployée par Docker (Coolify). |

L'interface calcule **côté client** : aucune donnée n'est envoyée à un serveur. L'API est un service séparé, interne au réseau Docker, appelé par Cotorico.

---

## 2. Structure des fichiers

```
utilitaires/magotculteur/
├── index.html              # Point d'entrée HTML, handlers onclick en inline
├── magotculteur.css        # Styles de l'application
├── informations.md         # Spécification fonctionnelle
├── architecture.md         # Ce document
├── etat-des-lieux-*.md     # Audit : bugs, fonctionnalités, calculs, dette (avec leur statut)
│
├── src/                    # Sources TypeScript
│   ├── types.ts            # Interfaces partagées (EngineOpts, CoveringSetResult, messages worker…)
│   ├── engine.ts           # Moteur de calcul pur (pas de DOM), point d'entrée compute()
│   ├── worker.ts           # Web Worker : appelle compute() sur sa part (shard)
│   ├── links.ts            # Libellés d'issues + liens calc-couverture / couv-seq (sans DOM, partagé avec l'API)
│   └── app.ts              # État, rendu, pool de workers, préférences, exposition window.*
│
├── api/                    # API HTTP interne (Cotorico), cf. api/README.md
│   ├── server.mjs          # GET /health, POST /compute (worker_threads par part de calcul)
│   ├── build.mjs           # Bundle esbuild → api/dist/server.mjs (`npm run build:api`)
│   └── Dockerfile          # Image de l'app Coolify `magotculteur-api`
│
├── tests/                  # Tests du moteur (`npm test`), cf. 6. Tests
│   ├── engine.test.mjs     # Invariants + comparaison aux instantanés, par scénario
│   ├── scenarios.mjs       # Scénarios : cotes figées + réglages
│   ├── helpers.mjs         # Chargement, évaluation issue par issue / déroulement par déroulement
│   ├── fixtures/           # Cotes figées (copies de fichiers de debug)
│   └── snapshots/          # Instantanés des résultats (`npm run test:update`)
│
├── public/
│   ├── versions.js         # CURRENT_VERSION (pied de page, API) + versions archivées
│   └── v3.3.4/             # Ancienne version figée, accessible depuis le pied de page
│
├── vite.config.ts          # Config Vite (worker ES ; en dev, sert les fichiers du dépôt parent)
├── tsconfig.json
├── package.json            # Scripts : dev, build, preview, build:api, start:api
│
└── dist/                   # Build de production (`npm run build`)
```

Fichiers partagés à la racine du dépôt (`calleau-utils/assets/`), chargés au démarrage par `fetch` (non bundlés) :

| Fichier | Contenu |
|---|---|
| `coverage-rules.json` | Règles de couverture, **générées** depuis `coverage-rules-src/` (cf. 4.2). |
| `sites-informations.json` | Informations par site (taux de conversion freebet, freebet fractionnable, bonus de bienvenue, mise minimale `min_stake`…), utilisées pour l'affichage, les liens et les mises minimales par défaut. |
| `sport-durations.json` | Durées des matchs par sport pour le séquentiel (personnalisables dans l'interface). |

---

## 3. Architecture des modules

```
index.html ── onclick="tryRender()" ──► window.tryRender
                                              │
                                              ▼
                                   src/app.ts (thread principal)
                                   • état, paramètres, préférences (localStorage)
                                   • buildEngineOpts() → EngineOpts
                                   • pool de N workers (N = cœurs, 8 au plus), shard { index, count }
                                   • agrège, trie, affiche (tableau paginé, filtres, détail)
                                              │ postMessage({ type: 'compute', payload })
                   ┌──────────────────────────┼──────────────────────────┐
                   ▼                          ▼                          ▼
            src/worker.ts              src/worker.ts       …      src/worker.ts
                   └────────── compute(data, opts, onProgress, shard) ───┘
                                              │
                                              ▼
                                   src/engine.ts (fonctions pures)
                                   • getTopEvents / computeSimult
                                   • prepareSeq / computeSeq
                                              │
                                              ▼
                                   src/types.ts (interfaces partagées)

api/server.mjs (Node) ── worker_threads × WORKERS ── compute() ── links.ts (liens des résultats)
```

### EngineOpts

Tout ce qui influence le calcul passe par `EngineOpts` (`src/types.ts`), construit par `buildEngineOpts()` dans l'interface ou reçu tel quel par l'API. Le moteur est ainsi pur et rejouable : un fichier de debug (bouton « bug ») contient les cotes et les `engineOpts`, et redonne les mêmes résultats.

| Champ | Rôle |
|---|---|
| `coverageRules` | Règles de couverture (`coverage-rules.json`). |
| `betType` | `'fb'` (freebet) ou `'cash'`. |
| `sites` | Par site : `freebetAmount`, `freebetPriority` (1 = tout utiliser, 2 = pour compléter, 3 = ne pas utiliser), `missions` (importance, mode et montant, objectif, cote min., cote min. par sélection, sélections min.). |
| `allowedNLegs` | Nombres de sélections par pari, ex. `[1, 2, 3]`. |
| `amountMode`, `amount` | Contrainte de montant du mode simple : `mise_totale`, `mise_min_par_pari`, `profit_net_min`, `profit_brut`. |
| `amountConstraints?` | Cash, mode avancé : une contrainte par mission de référence (`{ mode, amount, site? }`), toutes respectées, la plus exigeante fixe les mises. |
| `cashObjective` | Cash : `'miser'`, `'gagner'` ou `'perdre'`. |
| `coteMin`, `coteMinParSelection` | Filtres des paris placés sur les sites obligatoires (cote brute ; jamais sur un Lay). |
| `coteMax?` | Cote maximale, même périmètre (API uniquement). |
| `seqTiming?` | Durées des matchs pour enchaîner les sélections du séquentiel ; absent : 90 min entre coups d'envoi. |
| `allowSeq`, `allowSimult`, `allowUni`, `allowMulti`, `allowSym`, `allowAsymLight`, `allowAsym` | Méthodes cochées. |
| `allowMissionGuaranteed?`, `allowMissionConditional?` | Cash, missions obligatoires Gagner / Perdre (v7.19.0) : garder les résultats « Mission garantie » et / ou « Mission ou remboursé » (cf. 4.3). Absent = `true`. L'interface envoie `true` aux deux quand la paire est grisée. |
| `maxMissionIssuesPerSite?` | « Mission ou remboursé » (v7.24.0) : nombre maximum d'issues d'un site jouées avec un pari qui remplit une de ses missions obligatoires Gagner / Perdre (cf. 4.3). Absent ou 0 = pas de limite. L'interface ne l'envoie que si « Mission ou remboursé » est disponible et coché. |
| `minStakes?` | Mise minimale par site (v7.24.0), ex. `{ "PIWIx": 7 }` (cf. 4.3). Absent = aucune. L'interface l'envoie si la case est cochée : défauts `min_stake` de `sites-informations.json`, valeurs modifiées dans les préférences. |
| `boostPct?`, `boostSite?` | Boost de cote (Cash) : seuls des résultats avec une issue boostée sur ce site sont produits. |

### Protocole Worker

```
app.ts  ──► { type: 'compute', payload: { data, opts, shard: { index, count } } }   ──► worker.ts
app.ts  ◄── { type: 'progress', label, detail, pct, done, total }                   ◄── worker.ts
app.ts  ◄── { type: 'result', results: CoveringSetResult[] }                        ◄── worker.ts
```

Chaque worker ne traite que les combinaisons dont le numéro vérifie `numéro % count === index` (simultané puis séquentiel). Il annonce dès le départ le nombre de combinaisons de sa part : l'interface additionne les workers pour une seule barre de progression. Les calculs préparatoires (matchs retenus, sélections du séquentiel) sont refaits par chaque worker.

Annulation : `worker.terminate()`, sans message (le calcul est synchrone, le worker ne lirait un message d'annulation qu'une fois fini). Erreur d'un worker : tous les workers sont arrêtés et un message s'affiche sous le bouton Calculer.

---

## 4. Fonctionnement du calculateur

### 4.1 Données d'entrée

L'utilisateur colle un JSON représentant les cotes disponibles. Structure attendue :

```json
{
  "<eventKey>": {
    "dateTime": "2025-06-14T15:00:00Z",
    "sport": "Foot",
    "opponents": { "1": "PSG", "2": "OM" },
    "competition": "Ligue 1",
    "markets": {
      "1X2": {
        "1": { "betclic": 2.10, "winamax": 2.05 },
        "X": { "betclic": 3.40 },
        "2": { "betclic": 3.20 }
      },
      "Double Chance": {
        "1X": { "betclic": 1.30 },
        "X2": { "betclic": 1.45 },
        "12": { "betclic": 1.25 }
      }
    }
  }
}
```

Pour les exchanges (Betfair, PIWIx…), les cotes sont des objets `{ Back: { odds, odds_net }, Lay: { odds, odds_net } }` : `odds` est la cote brute (affichée, utilisée par les filtres), `odds_net` la cote commission déduite (utilisée par les calculs). Les données sont utilisées telles quelles : le moteur ne trie pas les matchs (déjà commencés, cotes anciennes…).

**Sources des données** (`src/app.ts`) :

| Source | Mécanisme |
|---|---|
| Saisie / bouton « Coller » | Texte collé dans la zone JSON |
| Extension Betxtractor, « Ouvrir avec… » | Presse-papier + `?autopaste=1` |
| `?data=<base64>` | JSON dans l'adresse (petits jeux de données) |
| Fichier de Betxtractor-3000 (« Télécharger / Copier le JSON ») | `{ format: "betx3000-export", extractions, tableau }` : `unwrapBetx3000()` ne garde que `tableau` (format ci-dessus) ; `extractions` sert à l'import dans l'extension (v7.2.0) |
| Betxtractor-3000, « Ouvrir dans le Magotculteur » | `?source=betx3000` + `postMessage` (v7.2.0), cf. ci-dessous |

Échange avec Betxtractor-3000 (`receiveFromBetx3000()`) : la page ouverte envoie `{ type: "magotculteur:ready" }` à `window.opener` toutes les secondes ; Betxtractor-3000 répond, dès que sa conversion est prête, `{ type: "betx3000:tableau", tableau, stats, mappings }` (ou `{ type: "betx3000:error", error }`). Seuls les messages de la fenêtre d'origine et des adresses `https://betxtractor-3000.calleau.org`, `https://uat.betxtractor-3000.calleau.org` (et `http://localhost`) sont acceptés. Pas de presse-papier ni de limite de taille. Sans réponse en 3 min : message d'erreur. Le paramètre `source` est retiré de l'adresse une fois les cotes reçues (un rechargement n'attend plus rien).

### 4.2 Règles de couverture (`coverage-rules.json`)

Le fichier `assets/coverage-rules.json` définit quels paris se couvrent mutuellement. Chaque règle liste des **groupes** (A à I, soit 2 à 9 issues) représentant des issues mutuellement exclusives et exhaustives.

```json
{
  "issues": 2,
  "A": [
    { "market": "1X2",    "issue": "1",  "betType": "Back" },
    { "market": "DC",     "issue": "X2", "betType": "Lay" }
  ],
  "B": [
    { "market": "1X2",    "issue": "1",  "betType": "Lay" },
    { "market": "DC",     "issue": "X2", "betType": "Back" }
  ]
}
```

Les marchés et issues supportent les **regex** (`"/^Total .+$/"`) et les **templates** (`"$1$2~+-"`) pour des règles génériques (Over/Under, Asian Handicap, etc.).

**Ce fichier est généré** : ne pas l'éditer à la main. Les sources sont dans `assets/coverage-rules-src/`, et `node scripts/build-coverage-rules.mjs` le régénère (lancé aussi par `scripts/build-site.sh`). Le fichier généré reste commité pour le dev et les autres utilitaires qui le lisent (`welcome-bonus-json`).

- `equivalences.json` : issues nommées, avec leurs paris **Back** équivalents et leur complément.
  ```json
  "1":  { "complement": "X2", "bets": ["1X2|1", "Asian Handicap|1 (-0,5)"] },
  "X2": { "complement": "1",  "bets": ["DC|X2", "Asian Handicap|2 (+0,5)", "Écart de buts|2 (0:1)"] }
  ```
- `rules.json` : une entrée `{ "sides": [...] }` liste 2 à 9 issues mutuellement exclusives, chacune étant un nom d'issue ou un pari brut `"Marché|Issue"`. Préfixé de `~`, un côté désigne le contraire de l'issue (`"~1"` = X2) ; `{ "sides": ["HT/FT 1/1", "~HT/FT 1/1"] }` décrit ainsi un Back contre le Lay de la même issue. Toute autre entrée (regex, templates) est recopiée telle quelle.

Développement d'un côté : Back de ses paris + Lay des paris de son complément (complément déclaré et, pour une règle à 2 issues, l'autre côté). Ex. `{ "sides": ["1", "X2"] }` → A = Back 1X2 1, Back AH 1 (−0,5), Lay DC X2, Lay AH 2 (+0,5), Lay EH 2 (0:1). Le script refuse une issue inconnue, un complément non réciproque, une règle à 2 issues dont les côtés ne sont pas complémentaires ou un côté sans aucun pari.

Côté moteur (`getCoverSets`) :
- les alternatives d'un même côté sont des façons équivalentes de jouer la même issue ; celles battues partout (une autre alternative du même type, cotée sur chacun de leurs sites à une cote ≥) sont écartées (`pruneDominatedAlts`). Sans perte, et cela évite l'explosion du produit cartésien (HT/FT : 2 marchés × 9 issues = 512 cover sets sinon) ;
- les cover sets de plus de 4 issues (`MAX_SIDES_IN_COMBO`) ne servent qu'en simple match, pas en combiné (`getComboCoverSets`) ;
- ils sont calculés une fois par match et par calcul (v7.17.0) : cache par objet des cotes → objet des règles → match (`WeakMap`, libéré avec les données d'un calcul), ensembles gelés (`Object.freeze`) pour qu'aucun appelant ne les modifie.

**Top 5 / Top 10 / Top 20 / Leader 1er tour** (golf, v7.26.0) : une règle par marché, même forme que le Vainqueur (Back `/^(.+)$/` contre Lay `$1`) : 2 issues « le golfeur est dans le Top » / « il n'y est pas », jamais une partition des golfeurs (5, 10 ou 20 gagnants). Deux couvertures d'un même tournoi ne sont jamais combinées (une couverture par événement dans un combiné).

**Buteur / Premier Buteur** (v7.34.0) : couverts par la règle générique Back `/^(.+)$/` contre Lay `$1`, aucune règle propre ; les joueurs ne forment jamais une partition (plusieurs peuvent marquer). `SCORER_MARKETS` et `substituteRisk` (`engine.ts`) servent à l'affichage seulement : joueur ajouté par `resultEventLabel`, rappel dans `buildDetailContent` tant que `compositions` n'est pas `true` sur le match.

**Vainqueur d'un tournoi** (golf, v7.25.0) : règle écrite à la main dans `rules.json` (regex) : côté A = Back de n'importe quelle issue du marché `Vainqueur` (`/^(.+)$/`), côté B = Lay de la même issue (`$1`). Un tournoi a ~150 issues : pas de partition en Back seul, la couverture passe par un exchange. Nom affiché (v7.25.1) : `eventDisplayName` rend `nom_event` pour un événement `type: 'competition'` (ses `opponents` sont les golfeurs) ; `issueLabelText` laisse l'issue telle quelle (pas de « 1 » / « 2 » traduits en participant). Liste des résultats (v7.25.2) : `resultEventLabel` ajoute au nom du tournoi le ou les participants pariés dans ce résultat (colonne Événement(s) et recherche).

**Paris perso bet365** (v7.28.0) : marchés combinés d'un même match au format du Tableau (onglet « Pari personnalisé » de bet365, extension Betxtractor ≥ 7.4.50 : base du ticket « BTTS » en préfixe). Issues nommées `BTTS Oui` / `BTTS Non` (`equivalences.json`, compléments l'une de l'autre) : un côté « BTTS Non » se joue en Back de BTTS Non **ou** en Lay de BTTS Oui. Partitions (`rules.json`) :
- `1X2 & BTTS` : `1 & Oui` / `X & Oui` / `2 & Oui` + BTTS Non ; `BTTS Oui` + `1 & Non` / `X & Non` / `2 & Non` ; les 6 issues ;
- `BTTS & DC` + l'issue restante du `1X2 & BTTS` + BTTS Non (ex. `1X` + `2 & Oui`) ;
- règles à motifs sur tout marché `/^BTTS & .+$/` (+ BTTS Non) : `+x` / `-x` d'une même ligne (`$1~+-$2`), `a-b buts - Oui` / `- Non`, `Oui` / `Non`, `1` / `X` / `2`, `MT1` / `MT2` / `Égalité`.
Les règles de plus de 4 issues ne servent qu'en simple match (`MAX_SIDES_IN_COMBO`).

**Basket, Vainqueur & Total points** (v7.29.0) : vainqueur prolongations incluses + plus / moins de points du match, issues `1 & +210,5` / `2 & -210,5` (jamais de nul). Marché `Vainqueur & Total points` = les marchés tout faits de Betclic, Unibet, Winamax et Betify (ligne principale), `Combi_Vainqueur & Total points` = le même pari en MyCombi Betclic sur plusieurs lignes (Betxtractor-3000 ≥ 0.58.0, noms rangés par le `ComboNormalizer` de l'extension ≥ 7.4.54). Deux règles écrites à la main dans `rules.json` (côté A en regex sur les deux marchés, autres côtés : les deux marchés en alternatives) :
- 3 issues : `A & ±x` / `A & ∓x` (même équipe, autre côté du total, `$2~+-$3`) / vainqueur de l'autre équipe (`12|$1~12` en Back, ou `12|$1` en Lay) ;
- 4 issues : `1 & +x` / `1 & -x` / `2 & +x` / `2 & -x`.
`isPersoMarket` exclut `Vainqueur & Total points` (marché tout fait, jamais construit par le joueur) : pour une mission « Paris perso » (ex. Betclic « gagner un MyCombi de cote ≥ 3 »), seul le `Combi_` compte. Avec l'objectif Gagner, le moteur trouve aussi deux MyCombi d'une même équipe (`1 & +x` et `1 & -x`, tous deux de cote ≥ 3) couverts par la victoire de l'autre équipe : la mission réussit dès que l'équipe gagne (test `basket-vainqueur-total.test.mjs`, cotes du 14/12/2026).

**Mi-temps / fin de match** : marchés `HT/FT` et `Combi_HT/FT` (myCombi Betclic), issues `1/1` … `2/2` (mi-temps / fin de match), équivalents issue par issue. Partition à 9 issues, et chaque issue contre son Lay.

**Tirs** (football, v7.35.0) : `1X2 Tirs` et `1X2 Tirs cadrés` (qui fera le plus de tirs), une partition à 3 issues `1` / `X` / `2` chacun (`rules.json`), sans lien entre eux ni avec le `1X2`. `Total tirs`, `Total tirs cadrés` et les totaux d'une équipe (`… équipe 1|2`) passent par la règle générique `/^Total .+$/`. Tests : `tests/tirs.test.mjs`.

**Résultat d'une mi-temps** (Betclic) : marchés `1X2 MT1` (1ère mi-temps seule) et `1X2 MT2` (2ème mi-temps seule), issues `1` / `X` / `2`. Chacun forme une partition à 3 issues (Lay : règle générique Back/Lay). `1X2 MT1` est aussi relié au marché `HT/FT` : une issue `1X2 MT1` vaut les 3 issues `HT/FT` de même résultat à la mi-temps (`1X2 MT1|1` = `1/1` + `1/X` + `1/2`). D'où 6 partitions mixtes (remplacer 1 ou 2 des 3 blocs `HT/FT` par l'issue `1X2 MT1` correspondante), à 5 ou 7 issues donc en simple match uniquement. `1X2 MT2` n'a pas d'équivalent (le résultat de la 2ème mi-temps seule ne se déduit pas du `HT/FT`).

**Écart de buts** (handicap européen, format Betxtractor) : issues `1 (a:b)`, `X (a:b)`, `2 (a:b)` où `a:b` = buts d'avance donnés au domicile / à l'extérieur. Avec g = buts dom. − buts ext. et t = b − a : `1` ⇔ g > t, `X` ⇔ g = t, `2` ⇔ g < t. Chaque ligne forme une partition à 3 issues (règle générique par regex). Équivalences : `2 (0:1)` = X2, `1 (1:0)` = 1X. Partitions à 4 issues : `1 (0:1)` / `X (0:1)` / `X` / `2` et `1` / `X` / `X (1:0)` / `2 (1:0)`.

**Rugby** (Betclic, v7.23.0 ; formats produits par Betxtractor ≥ 7.4.47 et Betxtractor-3000 ≥ 0.30.4) :
- **Totaux** : la règle Over/Under prend tout marché `Total …` (`/^Total .+$/`, avant `/^Total \w+$/`, un seul mot) : `Total points`, `Total essais`, et les totaux d'une équipe `Total points équipe 1`, `Total essais équipe 2`.
- **Écart de points** : handicap à 2 issues, lignes à demi-point, même format et même règle que l'`Asian Handicap` (`1 (-27,5)` contre `2 (+27,5)`). Équivalences : `1 (-0,5)` = 1, `2 (+0,5)` = X2, `2 (-0,5)` = 2, `1 (+0,5)` = 1X (le nul reste possible en rugby).
- **1ère équipe à N points** : issues `1` / `Aucune` / `2`, partition à 3 issues (marché en regex `/^1ère équipe à \d+ points$/`, issues relues dans le même marché par `$market`).

Le libellé d'un handicap à 2 issues dans les liens (`issueLabelText`) donne le nom de l'équipe : `1 (-27,5)` → « Stade Toulousain (-27,5) » (Asian Handicap compris).

### 4.3 Pipeline de `compute()`

```
compute(data, opts, onProgress, shard)
  ├─ getTopEvents()        30 matchs pour les combinés simultanés (cf. 4.4)
  ├─ prepareSeq()          sélections et chaînes du séquentiel (cf. 4.5)
  ├─ total des combinaisons → une seule barre de progression
  ├─ computeSimult()       simples (tous les matchs) et combinés simultanés
  ├─ computeSeq()          combinés séquentiels
  ├─ filterMissionCoverage()  étiquette missionGuaranteed, écarte la catégorie non cochée
  └─ résultats triés par profit (concat et non push(...) : plus de 100 000 résultats possibles)
```

Chaque résultat (`CoveringSetResult`) décrit un covering set : méthode (`timing` seq / simult, `placement` uni / multi, `symmetry` sym / asym-light / asym), paris (`bets` : sélections, site, cote, mise, freebet ou cash, principal ou couverture, étape du séquentiel, liability d'un Lay), profit (signé), taux, cash engagé, missions satisfaites, `missionGuaranteed` et, avec un boost, le profit sans boost.

**Mission garantie / Mission ou remboursé** (v7.19.0, `isMissionGuaranteed`) : en Cash avec une mission obligatoire d'objectif Gagner ou Perdre, chaque résultat reçoit `missionGuaranteed` (absent sinon). `resultScenarios` liste ses issues, chacune avec les paris placés et les paris gagnants : en simultané, une issue par sélection (paris de même sélection sur plusieurs sites regroupés), tous les paris placés ; en séquentiel, un déroulement par couverture (placés : combinés + couvertures des étapes ≤ la sienne) et un par combiné (tout placé, ce combiné seul gagnant). Garantie si, sur chaque issue, chaque mission est validée : Gagner, un pari gagnant la remplit ; Perdre, un pari placé perdant la remplit (`betMeetsMission`, mêmes critères que `checkAllMissions` : cash, pas un Lay, sélections min., cotes min., montant). Le classement se fait sur les critères réels des paris, pas sur leur rôle : une couverture séquentielle placée sur le site peut remplir une mission Gagner. Rien n'est calculé autrement : sans filtre, ce sont les mêmes résultats qu'avant, seulement étiquetés. Une mission « ou remboursé » a toujours une issue à 0 € (les paris figés de Gagner / Perdre rendent la mise totale).

**Rétrogradation en couverture** (v7.22.0, `bestDemoted` dans `trySimult`, paramètre `demoteFrom` de `makeSimultResult`) : en Cash, objectif Gagner ou Perdre, avec un site obligatoire, un pari qui remplit la mission hors montant est toujours principal, donc soumis au montant. Sur un site où tout la remplit (uni-site Betclic, cote min. 2, nuls à 22 et 31,9), il n'y a aucune couverture : perte égale partout, et la mise min. par pari tombe sur la plus forte cote, qui fixe l'échelle (-31,77 € pour 191 € misés). Pour chaque répartition des sites (uni-site, avec ou sans complément, multi-sites), des variantes où les paris des sites obligatoires dont la cote affichée atteint un seuil passent en couverture (jamais un Lay ni le pari boosté) : chaque cote présente est essayée comme seuil sauf la plus petite, la variante au meilleur profit est ajoutée au résultat sans rétrogradation. Avec une mise min., c'est l'optimum : les plus fortes cotes ont les plus petites mises (ce sont elles qui fixent l'échelle) et, à seuil donné, chaque pari moins coté laissé principal augmente `dutchK`. Même exemple : nuls en couverture, -3,57 € pour 20 € misés. Calculé aussi quand « Mission ou remboursé » est décoché : un pari rétrogradé qui garde le montant valide encore la mission (résultat garanti). `computeSimult` garde le meilleur résultat par structure **et par catégorie** (garanti / ou remboursé, `isMissionGuaranteed` dans la clé) : sinon la variante, moins perdante, effacerait le résultat garanti de la même structure. Séquentiel inchangé.

**Issues max. à la mission par site** (v7.24.0, `missionIssuesOverLimit`, `breaksIssueLimit`) : avec `maxMissionIssuesPerSite`, un résultat « ou remboursé » (`isMissionGuaranteed` = false) est écarté si un site a plus d'issues (sélections distinctes, `betIssueKey`) dont un pari remplit une de ses missions obligatoires Gagner / Perdre (`betMeetsMission`). Contrôlé là où un résultat en écarte un autre, pour qu'un résultat refusé ne masque pas une variante valable : `bestDemoted` (meilleur seuil de rétrogradation), `computeSimult` (`offer`, meilleur résultat par clé) ; puis `filterMissionCoverage` (séquentiel compris). Les résultats garantis ne sont pas concernés.

**Mises minimales par site** (v7.24.0, `minStakeFactor`, `stakesScalable`) : avec `minStakes`, chaque pari (principal ou couverture, freebet ou cash ; mise d'un Lay, pas la liability) atteint le minimum de son site. Facteur f = max(minimum / mise) ; toutes les mises (et liabilities), le profit et le cash engagé sont multipliés par f : rapports entre paris, taux et objectif conservés. Contraintes de montant inchangées (ce sont des minimums), sauf `mise_totale` (total imposé) : résultat écarté (`stakesScalable`). Mise en œuvre :
- `makeSimultResult` : juste avant `checkAllMissions`. Un complément au meilleur site sous le minimum : recalcul sans complément (le multiplier par 40 pour 0,18 € n'aurait pas de sens).
- `makeMultiP1Result` (freebets joués en entier) : écarté.
- Séquentiel Cash : S (`seqUnitsScale`) relevé par f, calculé sur les unités (combinés et couvertures) ; Freebet : X (retour d'un combiné) relevé, paris reconstruits (`fbBets`).
Sans `minStakes` ni `maxMissionIssuesPerSite`, les résultats sont identiques à la v7.23.0 (instantanés de tests inchangés).

Règles transverses :
- **Sites obligatoires** (`getObligatorySites`) : en Freebet, les sites en priorité 1 ; en Cash, les sites à mission obligatoire. En Freebet, un site à mission obligatoire sans priorité 1 reçoit au moins un pari cash (`getRequiredSites`).
- **Missions** (`checkAllMissions`) : seuls les paris cash comptent, jamais un Lay ; nombre de sélections, cote min., cote min. par sélection et montant (`mise_min`, `profit_net_min`, `profit_brut`). Un résultat qui ne remplit pas toutes les missions obligatoires est écarté ; en Freebet, chaque freebet en priorité 1 doit être joué à 98 % au moins.
- **Exchanges** : pas de combiné sur un exchange (ni simultané, ni séquentiel). Un Lay ne sert qu'à couvrir : il n'est soumis à aucune cote min. / max. et ne compte pour aucune mission.
- **Cotes** : la cote brute pour tous les filtres de cote, la cote nette (commission déduite) pour les calculs. Cote d'un combiné arrondie au centime (`roundCombo`), comme sur un ticket.

### 4.4 Simultané (`computeSimult`)

Tous les paris d'un covering set sont placés en même temps.

**Matchs parcourus** : tous pour les simples ; pour les combinés, les 30 retenus par `getTopEvents` (v7.15.0). Chaque match reçoit deux notes, sur ses covering sets combinables et sans exchange : **uni-site** (toutes les issues sur un même site obligatoire) et **multi-sites** (chaque issue sur un site obligatoire ou sur le meilleur autre site, au moins une sur un site obligatoire ; en freebet : freebet sur les sites obligatoires, cash ailleurs, taux = (1 − Σ 1/o cash) / Σ 1/(o − 1) freebet). Les 30 matchs sont pris alternativement dans les deux classements, chacun seulement si son placement est coché. Sans site obligatoire, tous les sites sont notés.

**Covering sets** : `forEachCombo` parcourt les combinaisons de N matchs ; les méthodes cochées construisent les paris à partir des covering sets de chaque match :

| Méthode | Construction |
|---|---|
| **Symétrique** (`sym`) | Produit cartésien des covering sets des N matchs (`forEachCoverSetCombo`, `generateCoveringBets`) : 3 × 3 = 9 combinés pour deux 1X2. |
| **Asym. léger** (`asym-light`, `scoreAsymLightSplits`) | Un match ancre : K de ses issues combinées avec le produit symétrique des autres matchs, les autres issues de l'ancre en simples. Tous les découpages reçoivent une note rapide (meilleures cotes, mode de montant), sans construire leurs paris (v7.18.0) : les notes des paris élémentaires (issue de l'ancre seule, ou combinée avec un croisement des autres matchs) sont calculées une fois puis additionnées dans le même ordre, donc identiques. Seuls les 20 meilleurs découpages sont construits (`buildAsymLightLegs`) et calculés. |
| **Asymétrique** (`asym`, `getAsymStructures`, v7.11.0) | Un match ancre : chaque issue seule ou combinée avec son propre ensemble de couverture des autres matchs, au moins deux issues combinées avec des ensembles différents (sinon c'est un asym. léger ou un symétrique). Pour chaque autre match, ses meilleurs ensembles (4 à 2 matchs, 2 au-delà) ; pour chaque issue, ses 3 meilleures combinaisons et le simple ; les 20 structures au meilleur score sont calculées. |

**Placement** (`trySimult`) : les répartitions des paris d'un covering set entre les sites.
- **Uni-site** : tous les paris sur le site obligatoire (s'il y en a un), ou sur chaque site s'il n'y en a pas ; rien avec deux sites obligatoires ou plus.
- **Multi-sites** : chaque pari sur son meilleur site, puis toutes les répartitions « un site obligatoire / meilleur autre site » par pari (n ≤ 8) ; au moins deux sites et un pari sur chaque site obligatoire. Avec plusieurs sites obligatoires, chacun est essayé sur chaque pari ((k + 1)^n répartitions, v7.20.0) ; au-delà de `MAX_SITE_ASSIGNMENTS` (1 024), le seul meilleur site obligatoire par pari (2^n, comme avant). Avant v7.20.0, seul le mieux coté l'était : mission Betclic (cote 2,5) + mission Unibet (cote 3), Arsenal à 3,06 / 3,02, aucun résultat puisque Unibet ne pouvait jamais prendre Arsenal. Une cote max. dépassée sur un site obligatoire y laisse le pari à un autre site.
- **Freebet, plusieurs sites en priorité 1** (`makeMultiP1Result`) : un programme linéaire (`solveLP`, simplexe en deux phases) choisit lui-même les sites, chaque freebet étant joué en entier.
- **Boost** (`trySimultWithBoost`) : chaque pari pouvant aller sur le site du boost est essayé comme pari boosté (cote 1 + (cote − 1) × (1 + boost %)) ; seuls les résultats boostés sont gardés.

**Mises** (`makeSimultResult`) :
- **Complément au meilleur site** (Cash, v7.20.0, `splitSurplus`) : un pari principal misé au-delà de son minimum (la plus exigeante des contraintes de montant qui le visent : mise min., profit net min. → montant / (cote − 1), profit brut → montant / cote) ne garde que ce minimum sur son site ; le reste de l'issue va sur le site non obligatoire le mieux coté (cote nette), en pari `cover` placé juste après le principal (même sélection). Les mises sont recalculées par programme linéaire (`solveLP`) avec les mêmes objectifs : issues fixes (couvertures en Gagner, principaux en Perdre) à 0 €, autres issues au même résultat P maximisé, total misé au plus celui du calcul sans complément. Gardé seulement s'il gagne au moins `SPLIT_MIN_GAIN` (1 centime) ; jamais en mise totale, avec un boost ou en Freebet. Appelé pour toutes les répartitions multi-sites ; en uni-site, la variante avec complément (alors multi-sites) s'ajoute au résultat tout sur le site si Multi-sites est coché. Si le complément fait passer un pari sous le montant de sa mission, le calcul sans complément est rendu. Ex. mission Betclic 5 € : Nul Betclic × 5 € + PIWIx × 0,84 € (-3,52 €) au lieu de Nul Betclic × 5,88 € (-3,60 €).
- **Freebet** : freebet sur les paris des sites obligatoires, cash ailleurs. Avec α = Σ 1/o (paris cash) et β = Σ 1/(o − 1) (paris freebet) : retour T = freebet / β, mise freebet T/(o − 1), mise cash T/o, profit = T × (1 − α). **Priorité 2** : une couverture passe en freebet sur un site en priorité 2 si le taux de conversion global (profit / freebets utilisés, priorité 2 comprise) s'améliore.
- **Cash** : taux = 1 / Σ 1/o. Un pari est principal s'il est sur un site obligatoire et remplit une mission obligatoire (hors montant), couverture sinon. `miser` : dutching, même résultat partout ; `gagner` : les couvertures remboursent le total misé (résultat nul), la perte est sur les principaux ; `perdre` : l'inverse. Les contraintes de montant fixent l'échelle, la plus exigeante l'emporte (`mise_min_par_pari` : la plus petite mise concernée atteint le montant ; `profit_net_min` : le plus petit gain net ; `profit_brut` : le plus petit retour ; `mise_totale` : le total).

### 4.5 Séquentiel (`computeSeq`)

Le combiné de N sélections Back (2 à 5) est placé sur un site (jamais un exchange) ; chaque sélection est couverte à part, **dans l'ordre** des matchs : la couverture d'un match n'est placée que si les sélections précédentes ont gagné. Pas de séquentiel pour 1 sélection (un simple est du simultané). Seule la méthode symétrique existe en séquentiel.

**Sites du combiné** (`prepareSeq`) : les sites obligatoires ; sans site obligatoire, les sites en freebet (Freebet) ou tous les sites (Cash).

**Sélections** (`SeqLeg`, `collectSeqLegs`) : une ou deux issues jouées (`MAX_SEQ_PRINCIPAL_ISSUES`, cote équivalente b = 1/Σ 1/b, supérieure à 1), les autres issues de la règle couvertes chacune sur son meilleur site (cote effective équivalente E = 1/Σ 1/e, k = E/(E−1)). Règles à 2 issues : `findCoversForOutcome` ; à 3 issues ou plus : ensembles de `getCoverSets`. Plusieurs combinés si des issues jouées sont multiples (produit cartésien ; tous rapportent X ; freebet : X = S / Σ 1/(B_c − 1)). **Placement** (`SeqPlacement`, v7.16.0) : les sélections sont préparées une fois par placement coché, **uni-site** (toutes les couvertures sur le site du combiné) et **multi-sites** (toutes sur d'autres sites, Lay compris), jamais mélangés dans un même résultat ; avec les deux cochés, chaque combiné sort dans les deux variantes. Par site du combiné et par placement, les 50 meilleures sélections (`seqPool`, `TOP_SEQ`), après les filtres de cote min. par sélection et de cote max.

**Chaînes** (`forEachSeqChain`) : matchs distincts, chacun commençant une fois le résultat du précédent connu : coup d'envoi du précédent + durée jusqu'à son résultat (`seqResultDelayMs` : sport du match, 1re mi-temps si ses marchés joués le sont, `sport-durations.json` ou durées personnalisées) + marge. Sans `seqTiming` : 90 min entre coups d'envoi. Les matchs sans date sont écartés.

**Formule freebet (profit égal sur chaque issue) :**
```
profit = amount × (B - 1) / K
où B = cote combinée Back, K = ∏ k_i, k_i = facteur de couverture du leg i
```

Pour un Lay : `k = (lGross - c) / (1 - c)` (avec `c` = commission de l'exchange)
Pour un Back adverse : `k = odds / (odds - 1)`

**Mode Cash :** variantes `miser` (retour égal), `gagner` (couvrir la perte), `perdre` (couvrir le gain). Les résultats suivent le **déroulement réel** (v7.12.0) : la couverture i n'est placée que si les sélections précédentes ont gagné ; si elle gagne, les couvertures suivantes ne sont jamais placées. Les contraintes de montant s'appliquent au combiné et aux couvertures placées sur son site (`seqUnitsScale`).

- `miser` : couvertures composées par k, même profit partout (T = S × B / K).
- `gagner` : chaque couverture rembourse tout ce qui a été misé avant elle, `C_i = (S + Σ_{j<i} C_j) / (E_i − 1)`. Toute couverture gagnante donne 0 € ; le profit affiché (négatif) est celui du combiné gagnant, `S × (B − 1) − Σ C`.
- `perdre` : `C_i = S × Π_{j<i} b_j × (b_i − 1)`, le combiné gagnant donne 0 €. Le profit affiché est la pire couverture gagnante, `C_i × (E_i − 1) − S − Σ_{j<i} C_j` (sans les couvertures suivantes, jamais placées).

**Boost** (Cash) : le combiné est le pari boosté s'il est seul et placé sur le site du boost ; les couvertures sont dimensionnées sur la cote boostée.

### 4.6 Dédoublonnage : les variantes sont gardées (200 au plus par combinaison en simultané)

Choix assumé (v7.11.0, F17) : le moteur renvoie **les variantes** d'une même combinaison de matchs (autres issues, méthodes, placements, sites), une ligne chacune. Seuls les doublons exacts sont fusionnés :

- **Simultané** (`computeSimult`, `bestPerCombo`) : clé = combinaison de matchs + paris (marché et issue de chaque pari) + méthode (`sym`, `asym`, `asym-light` avec son match ancre) + placement (uni / multi) + sites des paris. Pour une même clé, le meilleur profit est gardé (les répartitions de sites essayées par `trySimult` peuvent donner deux fois la même).
- **Plusieurs sites en priorité 1** (freebet) : un seul résultat par ensemble de couverture (programme linéaire, `makeMultiP1Result`).
- **Séquentiel** (`computeSeq`) : un résultat par combiné (chaîne de sélections), par site du combiné et par placement (uni / multi), sans fusion.

**Plafond par combinaison de matchs** (simultané, v7.30.0, `MAX_RESULTS_PER_COMBO` = 200, `makeTopResults`) : pour chaque combinaison de matchs et chaque catégorie (Mission garantie / ou remboursé, ou aucune), seuls les 200 meilleurs profits sont gardés. Le meilleur par clé est tenu dans une `Map` taillée aux 200 meilleurs quand elle atteint 250 (400 en v7.30.0) ; le profit du 200e devient un plancher, et un résultat sous le plancher de toutes les catégories ouvertes est rejeté sans calculer sa catégorie (`isMissionGuaranteed`). Une catégorie décochée n'est plus gardée du tout (elle était écartée à la fin par `filterMissionCoverage`). Sans ce plafond, deux matchs de TOP 14 avec ~100 covering sets chacun (totaux de points sur de nombreuses lignes, écarts, 1X2) donnaient 10 000 croisements × répartitions de sites = 280 000 résultats pour une seule paire (médiane −18 €, pire −2 575 €) : les 15 paires saturaient la mémoire (4 Go en Node) et plusieurs centaines de milliers de lignes remontaient à l'interface. Avec le plafond : 3 641 résultats, mêmes meilleurs résultats. Le temps de calcul, lui, ne changeait pas (≈ 5 s par paire en un thread, surtout `makeSimultResult` / `splitSurplus` / `solveLP` sur chaque croisement) : cf. borne de profit (v7.31.0). Le séquentiel n'est pas plafonné (un résultat par chaîne, déjà limité par `TOP_SEQ`).

**Borne de profit** (simultané, sans boost : Cash v7.31.0, Freebet v7.32.0, `simultProfitBound`) : une fois le plancher d'une combinaison établi, un croisement (dans `computeSimult`, avant `trySimult`) ou une répartition de sites (dans `trySimult`, avant `makeSimultResult` et ses variantes rétrogradées / avec complément) dont la borne n'atteint le plancher d'aucune catégorie ouverte n'est pas calculé ; résultats identiques (profits comparés à v7.30.0 sur tous les fichiers de debug, objectifs Miser / Gagner / Perdre ; seul peut changer, à profit égal au 200e rang, lequel de deux résultats ex æquo est gardé).
- Le profit Cash est le résultat net de l'issue la moins bonne. Avec B_k la meilleure cote effective du pari k (croisement : tous sites ; répartition : son site, ou son complément possible sur le meilleur site sans mission s'il est sur un site à mission) et inv = Σ 1/B_k > 1, une mission obligatoire « mise min. » remplie par le pari j (sur le site de la mission, cote ≥ cote min.) impose un retour ≥ L = montant × cote de j : profit ≤ L × (1 − inv), ou −L / B_j si les autres paris dépassent seuls 100 %. Meilleur des j possibles, plus basse des missions. inv ≤ 1 (arbitrage) : pas de borne.
- **Mission garantie** : chaque issue doit gagner avec un pari qui remplit chaque mission « Gagner », retour_k ≥ L_k pour tout k : profit ≤ max sur m ∈ {0, L_k} de m − Σ max(m, L_k) / B_k. Impossible (−∞) si un pari ne peut pas la remplir, ou s'il y a un autre site à mission obligatoire (chaque pari n'a qu'un site à mission, les compléments vont ailleurs) : sans cela le plancher de la catégorie, toujours vide, restait à −∞ et rien n'était écarté.
- **−∞** (aucun résultat possible) : une mission qu'aucun pari ne peut remplir (ex. mission Betclic cote ≥ 2 sur un croisement de favoris), un pari sans cote sur son site. Le calcul complet ne s'en apercevait qu'à `checkAllMissions`, après les mises.
- Sans plancher (moins de 200 résultats dans la combinaison), seule la faisabilité des missions est vérifiée, par répartition (`feasibilityOnly`) : la borne complète coûtait ~10 % sur les petits calculs pour rien.
- Les covering sets de chaque match sont parcourus du plus prometteur au moins prometteur (Σ 1/meilleure cote, `coverSetInv`) pour relever vite le plancher. Un tri complet des croisements par borne a été essayé : pas plus rapide (plus lent en Perdre).
- Cotes lues une fois par croisement (`legGroupInfo` en cache dans `trySimult`).

Mesures (une paire de TOP 14 de l'export du 2026-12-19, un thread) : Miser 5,7 → 2,5 s, Gagner 14,4 → 4,0 s, Perdre 12,7 → 7,9 s. Sur 11 045 croisements, 8 500 écartés d'avance (dont 6 700 impossibles). Export complet (8 matchs, combinés de 1 et 2, séquentiel compris) : Miser 63 → 28 s, Gagner 167 → 84 s, Perdre 150 → 108 s, mêmes profits. Petits calculs sans plancher : +3 à 8 %.

**Montant de chaque pari principal** (répartition connue, Miser, v7.33.0) : les contraintes de montant (mise min. par pari, profit net / brut min.) portent sur chaque pari principal de leur site (`scaleFor`), pas seulement sur celui qui remplit la mission : retour_k ≥ L_k pour chacun (`surelyPrincipal` : critères d'une mission obligatoire du site, cote min. par sélection non vérifiée = non compté), profit ≤ max sur m ∈ {0, L_k} de m − Σ max(m, L_k) / B_k. Ex. un outsider à 35,8 principal chez Betclic avec 5 € minimum : retour ≥ 179 € sur cette issue. Pas en Gagner / Perdre (un principal peut y être rétrogradé en couverture, `bestDemoted`). Combiné de 3 matchs de TOP 14 (export du 2026-12-19 14 h 24, missions Betclic et Unibet 5 €) : répartitions calculées 2,25 millions → 21 000, 248,7 → 96,6 s CPU.

**Asym. léger, présélection** (v7.33.0, `scoreAsymLightSplits`) : les notes des combinés d'une issue de l'ancre sont calculées une fois par issue (clé type + marché + issue), et non pour chaque ensemble de couverture de l'ancre qui la contient ; seuls les 20 meilleurs découpages sont gardés pendant la notation (insertion triée, ordre de découverte à égalité comme le tri stable d'avant), au lieu de garder tous les découpages (~9 millions pour ce combiné de 3) puis de les trier. Même trio : 96,6 → 65,1 s CPU.

**Freebet** (v7.32.0, `freebetProfitBound`) : tout résultat a le même résultat net P sur chaque issue ; rapporté au freebet utilisé F, P / F = (1 − Σ_cash 1/e) / Σ_fb 1/(o − 1). Au plus r_max, le même rapport avec les meilleures cotes (freebet : sites en priorité 1, ou 2 pour une couverture ; cash : tous les sites ; pour une répartition, la cote de son site), chaque issue en freebet ou en cash : programme fractionnaire dont l'optimum est un sommet, issues triées par (cote fb − 1) / cote cash, les premières en freebet (`bestFbRate`). Vrai aussi pour la priorité 2 (taux global sur F1 + F2), un pari de priorité 1 joué en cash pour une mission, et plusieurs sites en priorité 1 (programme linéaire, chaque freebet joué en entier). Profit ≤ r_max × F_max (× F_min si r_max < 0). F = freebets en priorité 1 (« Mise fb totale », le cas de Cotorico : fixe), relevé par la mise min. par pari (≤ montant × max(o − 1) × Σ 1/(o − 1)) ou le profit min. (≤ montant × Σ 1/(o − 1)), plus les freebets en priorité 2 (plafonnés au montant de leur site). Pas de borne avec des mises minimales par site relevables (facteur inconnu) ni avec un boost. Contrôles : 0 résultat au-dessus de sa borne sur ~1,7 million (5 fichiers de debug convertis en Freebet : priorité 1 seule, mise min., profit min., priorité 2, sans priorité 1, deux sites en priorité 1, mises minimales) ; calculs complets identiques à v7.31.0 (24 cas). Export TOP 14 du 2026-12-19 en Freebet, priorité 1 « Mise fb totale » 100 € : 18,3 → 7,5 s ; mise min. par pari : 16,3 → 2,8 s ; avec priorité 2 : 8,3 → 4,9 s ; petits calculs : écart dans le bruit de mesure. En prod (Cotorico, v7.30.0, 24 h jusqu'au 2026-12-19) : 55 à 97 s de calcul en moyenne par scan freebet, jusqu'à 180 s (délai de 3 min).

Volume : plusieurs milliers de résultats sont courants (avant v7.30.0, environ 176 000 pour 94 matchs, combinés de 1 à 3, toutes méthodes). L'interface les trie et les affiche par pages de 50 (« Afficher plus »), avec un filtre par colonne (dont la méthode) ; l'API ne renvoie que les `limit` meilleurs. Cotorico filtre ensuite ces variantes (ex. un seul pari sur le bookmaker) : ne garder qu'un résultat par combinaison de matchs lui en ferait perdre. Le plafond de 200 est au moins le plus grand `limit` de Cotorico (`RESULTS_LIMIT` = 200 en boost) : le top global d'une catégorie ne contient jamais plus de 200 résultats d'une même combinaison, il est donc identique.

**Calcul allégé, résultats identiques** (v7.36.0) : le même travail était refait de nombreuses fois.
- **Cotes des combinés** (`withInfoCache`, `joinLegs`, `legGroupInfo`) : un même combiné revient dans de nombreux croisements et répartitions de sites (foot : 464 510 lectures pour 20 217 cotes distinctes). Chaque groupe de sélections est un objet unique qui garde ses cotes par site : les sélections seules avec les covering sets du match, les combinés le temps d'une combinaison de matchs (`joinCache`, vidé à chacune). Seulement si une même combinaison de sélections revient en moyenne au moins `JOIN_MIN_REPEAT` = 3 fois (produit des `repeat` des matchs) : en TOP 14, où les ~100 covering sets d'un match sont presque tous différents, mémoriser coûtait ~40 % de plus. Les cotes étant gardées avec l'objet `data`, ne pas modifier celui-ci entre deux appels à `compute()`.
- **Mission garantie / ou remboursé** : les paris de même sélection sont reconnus par leur objet `legs` (celui du covering set) et non par une clé texte ; clé texte gardée en séquentiel.
- **Règles et dates** : regex compilées une fois (`regexCache`), noms normalisés mémorisés (`norm`), formats de date créés une fois.

**Plancher global** (v7.36.0, API, paramètre `limit` de `compute()`) : l'appelant ne gardant que les `limit` meilleurs résultats toutes combinaisons confondues, le `limit`-ième meilleur profit déjà trouvé par le worker, par catégorie, sert aussi de plancher à la borne de profit (`floorOf`). L'interface n'envoie pas de `limit` : elle affiche tous les résultats.

Contrôles : 11 fichiers de debug × 7 réglages (tel quel, Gagner, Perdre à deux missions, mises minimales, boost, freebet priorités 1 + 2, deux freebets en priorité 1, toutes méthodes), sur une partie des combinaisons de chacun : résultats identiques à la v7.34.0, et 50 / 200 meilleurs profits identiques avec `limit` (`tests/limite.test.mjs`). Temps processeur sans `limit` : foot −26 à −34 % (combinés de 3 compris), TOP 14 inchangé. API (8 workers, `limit` 200) : export foot du 2027-01-02 Perdre 6,5 → 3,9 s, Gagner 5,7 → 2,6 s ; TOP 14 du 2026-12-19 Miser 1,7 → 1,4 s.

### 4.7 Pas de cache des résultats

Chaque calcul repart de zéro (pool de workers, cf. protocole Worker). Les résultats affichés sont effacés dès qu'un paramètre change (`resetResults`) : il faut relancer « Calculer ».

### 4.8 Affichage et filtres

- **Lien calc-couverture, ligne « Fixe »** (v7.33.1, `calcCouvAnchor`) : le pari dont le montant est imposé, d'après les réglages passés au moteur (`amountMode`, `amount`, `amountConstraints` dans `LinkContext`). Cash simultané : le pari boosté, sinon le pari principal qui atteint tout juste sa contrainte (mise min., profit net ou brut ; avec plusieurs missions, celle qui a fixé les mises). Mise totale : le Total seulement si tous les paris sont des principaux, sinon le premier principal. Freebet et séquentiel : le premier principal. Avant, le mode avancé utilisait le mode de montant (caché) du mode simple, le plus souvent « mise totale », donc fixait le Total ; et la mise totale fixait le Total même avec des couvertures. Aussi dans les liens de l'API, donc de Cotorico. Testé par `tests/links.test.mjs`.
- **Lien calc-couverture, objectif Gagner** (v7.22.0, `buildCalcCouvUrl`, `LinkContext.cashObjective`) : en Cash simultané avec principaux et couvertures, une issue de couvertures seules est non distribuée (`d: 0`) : calc-couverture la cale sur 0 € (remboursement de la mise totale) et répartit la perte sur les issues des principaux, comme le moteur. Avant, toutes distribuées, donc perte égalisée et mises différentes de celles du résultat. Perdre inchangé.
- **Lien calc-couverture d'un freebet** (v7.21.0, `buildCalcCouvUrl`) : l'option Freebet de calc-couverture est activée (`g.fb`) et le détail marqué `fb: 1` ; les cotes réelles sont transmises (produit des colonnes pour un combiné) et calc-couverture retire lui-même 1 à la cote totale. Avant, la cote − 1 était écrite directement (un seul match) ou ramenée par un coefficient dans une colonne d'ajustement « Freebet : mise non rendue » (combiné) ; cette colonne ne sert plus qu'aux combinés boostés. L'intitulé de l'issue ne rappelle plus la « cote réelle ». Ces liens sont aussi ceux de l'API, donc de Cotorico.
- **Lien calc-couverture, plusieurs paris d'une même sélection** (v7.20.0, `buildCalcCouvUrl`) : une issue par sélection, ses paris en détails (complément au meilleur site, freebets de plusieurs sites en priorité 1). Issue fixe : tous les détails gardent leur mise ; autre issue : le premier détail (le principal) est figé (« Fixe détail »), les suivants s'ajustent. Avant, chaque pari était une issue à part, donc un calcul faux dans calc-couverture.
- **Tableau** : 50 résultats par page (« Afficher plus »), une ligne par covering set (méthode, matchs, dates, marchés, paris, cash engagé, cotes, résultat, taux) ; le détail d'une ligne liste les paris (site, cote, mise, gain, missions) et les liens vers calc-couverture / couv-seq (`links.ts`).
- **Lien calc-couverture d'un pari boosté** (v7.19.1, `buildCalcCouvUrl`) : l'option Boost de calc-couverture est activée (`g.b`), la case reçoit la cote **avant** boost et le % de boost (`dt.b`, retrouvé par `boostPctOf` depuis `odds` / `oddsBase`), la commission éventuelle dans la même case ; calc-couverture recalcule 1 + (cote − 1) × (1 + boost %). Un seul match : dans la colonne du match. Combiné sur plusieurs matchs : le boost porte sur le gain du combiné entier, ce que des cases boostées une à une ne donnent pas ; la cote du combiné avant boost (jusqu'à 4 décimales) va dans la dernière colonne (« Combiné boosté : cote avant boost »), avec le boost, et les colonnes des matchs restent vides sur sa ligne. L'intitulé de l'issue rappelle le boost et la cote boostée. Avant, la cote boostée était écrite directement. Ces liens sont aussi ceux de l'API, donc de Cotorico.
- **Lien couv-seq d'un combiné boosté** (v7.19.2, `buildCouvSeqUrl`) : couv-seq n'a pas d'option Boost mais ne se sert que de la cote totale du pari placé. Le pari est donc envoyé en mode « Cote totale » (`m: "total"`) avec la cote boostée (`to`, 4 décimales) ; les cotes individuelles avant boost restent dans `o`, et l'intitulé rappelle le boost et la cote avant boost. Avant, couv-seq recevait les seules cotes individuelles, donc la cote sans boost.
- **Tri** (`compareResults`) : colonnes Résultat, Date et Taux. Par défaut : taux décroissant en Freebet, profit décroissant en Cash (la mission au moindre coût).
- **Filtres** : un filtre par colonne (numérique, dates ou ensemble de valeurs, dont la méthode), et une recherche par nom de match.
- **Autres sites** (v7.27.0, `resultExtraSites`) : sites des paris d'un résultat moins ceux des paris `principal` (à défaut, `_simpleSite` en mode simple). Filtre de type `sites` : il garde les sites **décochés** (`excluded`), pour qu'un site d'un nouveau JSON reste accepté ; un résultat est retiré s'il a un site supplémentaire exclu. Options : `collectSites(_data)` plus les sites présents dans les résultats.
- **Issues max. à la mission par site** (v7.24.0, `setMaxMissionIssues`, `updateMaxMissionIssuesAvailability`) : champ sous la paire Mission garantie / ou remboursé, grisé sans « Mission ou remboursé » disponible et coché (`maxMissionIssuesActive`), préférence `maxMissionIssues`.
- **Mises minimales par site** (v7.24.0) : case `ff-cb-min-stakes` (préférence `minStakesOn`) et roue crantée (dialogue `ff-min-stakes-dialog`, `renderMinStakes`). Défauts : `min_stake` de `sites-informations.json` (`defaultMinStake`) ; valeurs modifiées dans la préférence `minStakesCustom` (`null` = pas de minimum, une valeur égale au défaut est retirée), « Valeurs par défaut » les efface (`resetMinStakes`). `minStakesOpt()` construit `EngineOpts.minStakes`.
- **Pills Mission garantie / Mission ou remboursé** (`renderMissionCoveragePills`, v7.19.0) : quand les deux cases sont cochées et disponibles au lancement du calcul (`_mcovPillsShown`), une pill par catégorie avec son meilleur résultat sur tous les résultats ; un clic l'active ou la désactive (`toggleMissionCoveragePill`, la dernière active ne peut pas l'être seule), filtre appliqué avant les filtres de colonnes. La disponibilité de la paire (`missionCoverageAvailable`) est remise à jour à chaque changement de paramètre (`resetResults`) et au chargement d'un JSON.
- **Notes** sous le bouton Calculer : paramètres du mode avancé, matchs sans date écartés du séquentiel ; erreurs de montant ou de calcul.
- **Debug** : le bouton « bug » télécharge l'état (cotes, `engineOpts`, règles, résultats), rejouable dans l'API ou par script.

---

## 5. Flux de données complet

```
Cotes collées / reçues (Betxtractor, Betxtractor-3000)
        │
        ▼
   onJsonChange()
   → JSON.parse → unwrapBetx3000() → _data
   → collectSites() → sélecteur de site, sites du mode avancé
        │
        ▼
   Utilisateur clique « Calculer »
        │
        ▼
   tryRender() [app.ts]
   → contrôle des montants, notes (mode avancé, matchs sans date)
   → buildEngineOpts()
   → N workers, postMessage({ type: 'compute', payload: { data, opts, shard } })
        │
        │   (N threads Worker)
        ▼
   worker.ts → compute(data, opts, onProgress, shard)
   → postMessage('progress') au fil du calcul
   → postMessage({ type: 'result', results })
        │
        │   (retour thread principal)
        ▼
   app.ts : les N parts reçues
   → _results = concaténation triée par profit
   → renderResults() → renderPage() (filtres, recherche, tri, 50 lignes)
   → buildTableRow() × 50 → innerHTML
        │
        ▼
   Utilisateur clique sur une ligne
   → toggleDetail() → buildDetailContent()
```

API : `POST /compute` → `runShards()` (WORKERS `worker_threads`, chacun `compute()` sur sa part) → concaténation triée par profit → `minProfit`, `limit` → liens (`resultLinks`).

---

## 6. Lancer en local

### Prérequis

- **Node.js** ≥ 18
- **npm** ≥ 9

### Installation (une seule fois)

```bash
cd utilitaires/magotculteur/
npm install
```

### Serveur de développement

```bash
cd utilitaires/magotculteur/
npm run dev
```

Vite démarre sur **http://localhost:5173**. Le hot-reload est actif : toute modification d'un fichier `src/*.ts` est reflétée immédiatement. En dev, Vite sert aussi les fichiers du dépôt parent (`theme.css`, `assets/*.json`…).

> **Important** : il faut passer par le serveur Vite (ou tout autre serveur HTTP local). Ouvrir `index.html` directement depuis le système de fichiers (`file://`) empêche le `fetch('../../assets/coverage-rules.json')` de fonctionner, ce qui bloque le démarrage de l'application.

### Build de production

```bash
cd utilitaires/magotculteur/
npm run build
npm run preview   # → http://localhost:4173
```

Sur le site, `scripts/build-site.sh` (racine du dépôt) lance ce build et copie `dist/` à la place de `utilitaires/magotculteur/` : les chemins relatifs (`../../assets/…`, thème) y retrouvent les fichiers du dépôt.

### API

```bash
cd utilitaires/magotculteur/
npm run build:api   # → api/dist/server.mjs
npm run start:api   # → http://localhost:8080 (GET /health, POST /compute)
```

Variables d'environnement, Docker et déploiement : `api/README.md`.

### Tests

```bash
cd utilitaires/magotculteur/
npm test              # bundle le moteur (tests/build.mjs) puis lance node --test (≈ 20 s)
npm run test:update   # régénère les instantanés après un changement voulu des résultats
```

Chaque scénario de `tests/scenarios.mjs` (Freebet P1, asymétriques en Freebet et en Cash, Cash Miser / Gagner / Perdre, boost, filtres de cote, sans mission, mode avancé, deux sites en priorité 1, priorité 2, deux bookmakers, deux missions sur deux sites obligatoires, complément au meilleur site, issues max. à la mission par site, mise minimale PIWIx en Cash et en Freebet) est calculé une fois, puis vérifié de deux façons :

- **Invariants**, vrais quel que soit le moteur : mises positives ; uni-site sur un site, multi-sites sur deux ou plus ; aucun combiné sur un exchange ; un Lay jamais principal ; missions obligatoires remplies ; cotes min., max. et min. par sélection respectées ; freebets en priorité 1 joués à 98 % ; un seul pari boosté ; séquentiel chronologique, couvertures selon le placement ; **résultat de chaque issue** (simultané) ou de chaque déroulement réel (séquentiel) conforme à l'objectif (égal partout en Freebet et en Miser ; 0 € sur une couverture gagnante en Gagner ; 0 € sur le combiné gagnant en Perdre), et profit affiché = pire cas ; calcul en 3 parts = calcul complet ; étiquette `missionGuaranteed` présente seulement avec une mission Gagner / Perdre, « ou remboursé » avec une issue à 0 €, « garantie » validée sur chaque issue (simultané, recalculé à part) ; en Gagner et en Perdre, chaque case seule ne garde que sa catégorie ; issues max. à la mission par site respectées par les résultats « ou remboursé » ; mises minimales par site respectées (et écartées en mise totale).
- **Instantané** (`tests/snapshots/<scénario>.json`) : nombre de résultats, empreinte de tous les résultats et les 10 meilleurs en clair. Tout changement de résultat le fait échouer : s'il est voulu, `npm run test:update` puis vérifier le diff des instantanés avant de commiter.

Les cotes de `tests/fixtures/` sont figées (fichiers de debug du 13/11/2026, VBET + PIWIx, et du 24/05/2026, Unibet ; un second bookmaker fictif est dérivé du second à graine fixe ; un match PSG / Arsenal Betclic + Unibet + PIWIx, défini dans `helpers.mjs`, sert les missions croisées et le complément, avec deux tests dédiés), avec leurs règles de couverture et durées des matchs : une modification de `assets/` ne change pas les tests. Pour ajouter un cas : un scénario dans `scenarios.mjs` (et au besoin un fichier dans `fixtures/`), puis `npm run test:update -- <nom>`.

### Commandes

| Commande | Description |
|---|---|
| `npm run dev` | Serveur de développement avec HMR |
| `npm run build` | Build de production dans `dist/` |
| `npm run preview` | Serveur statique sur le dossier `dist/` |
| `npm run build:api` | Bundle de l'API (esbuild) |
| `npm run start:api` | Lance l'API bundlée |
| `npm test` | Tests du moteur (invariants + instantanés) |
| `npm run test:update` | Régénère les instantanés (`-- <scénario>` pour un seul) |
