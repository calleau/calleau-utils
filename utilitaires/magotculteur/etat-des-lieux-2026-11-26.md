# État des lieux du Magotculteur — 26/11/2026

Analyse du code complet (v7.2.0) : `src/` (engine, app, links, worker, types), `index.html`, API. Le code est comparé à la spécification ([informations.md](informations.md)) et à [architecture.md](architecture.md).

## Sommaire

1. [Fonctionnement actuel](#1-fonctionnement-actuel)
2. [Bugs](#2-bugs)
3. [Fonctionnalités incomplètes ou peu logiques](#3-fonctionnalités-incomplètes-ou-peu-logiques)
4. [Calculs à valider](#4-calculs-à-valider)
5. [Dette technique et documentation](#5-dette-technique-et-documentation)
6. [Questions ouvertes](#6-questions-ouvertes)
7. [Ordre de correction proposé](#7-ordre-de-correction-proposé)

---

## 1. Fonctionnement actuel

- **Deux moteurs** :
  - **Simultané** (`computeSimult`) : symétrique, asymétrique et asymétrique léger ; uni-site et multi-sites.
  - **Séquentiel** (`computeSeq`) : un combiné principal de 2 ou 3 sélections, avec une seule couverture par sélection (celle dont la cote est la plus favorable).
- **Calcul parallèle** : jusqu'à 8 workers se partagent les combinaisons de matchs. Au-delà d'un match, seuls les 30 meilleurs matchs sont combinés.
- **Mode simple** : il est converti en configuration de sites.
  - Freebet : le site principal passe en priorité 1, avec le montant saisi comme freebet.
  - Cash : le site principal reçoit une mission obligatoire fictive (`simple_main`).
- **Mode avancé** : freebets et missions par site, mais une grande partie de la spécification n'est pas branchée (voir la partie 3).
- **Résultats** : triés par profit, avec un filtre par colonne et des liens vers calc-couverture et couv-seq.

---

## 2. Bugs

### Bugs majeurs

| # | Problème | Où | Effet |
|---|---|---|---|
| B1 | ✅ **Corrigé en v7.2.1** (tolérance `AMOUNT_EPS`). **Arrondi des nombres à virgule sur les montants de mission.** Le moteur cale une mise exactement sur le montant voulu, puis vérifie `mise >= montant`. Le résultat tombe parfois à 9,9999999 € pour 10 €. | [engine.ts:690](src/engine.ts#L690), [app.ts:181](src/app.ts#L181) | Environ **3 % des combinaisons valides sont écartées sans message** en Cash simple, avec « Mise min. par pari » ou « Profit brut » (mesuré sur 200 000 cas simulés). |
| B2 | ✅ **Corrigé en v7.2.2.** **« Cote min. par sélection » n'a aucun effet en Freebet simultané.** Le contrôle se trouve uniquement dans la partie Cash. | [engine.ts:902](src/engine.ts#L902) | Des combinés freebet sortent avec des sélections sous le minimum. |
| B3 | ✅ **Corrigé en v7.2.2.** **Le séquentiel ignore les cases Uni-site / Multi-sites.** | [engine.ts:1309](src/engine.ts#L1309) | Des résultats « Séq. · Multi » apparaissent même quand Multi-sites est décoché. |
| B4 | ✅ **Corrigé en v7.2.3.** **Freebet séquentiel en mode avancé** : la mise freebet vient du montant du mode simple (caché), et non du freebet disponible du site. Le contrôle des 98 % compare ensuite cette mise au freebet disponible. | [engine.ts:1511](src/engine.ts#L1511), [engine.ts:716](src/engine.ts#L716) | Aucun résultat si le montant caché est plus petit que le freebet. Mise supérieure au freebet disponible s'il est plus grand. |
| B7 | ✅ **Corrigé en v7.2.3.** **Configuration du mode avancé jamais sauvegardée** (`_advSites` absent des préférences). Le site principal est enregistré mais jamais relu. | [app.ts:54](src/app.ts#L54) | Freebets et missions sont perdus à chaque rechargement ou nouvel onglet. Le site principal repart sur le premier site par ordre alphabétique. |
| B8 | ✅ **Corrigé en v7.2.3** (avec B7). **Sites d'un ancien JSON conservés** : `_advSites` n'est jamais vidé. | [app.ts:910](src/app.ts#L910), [app.ts:159](src/app.ts#L159) | Une mission obligatoire restée sur un site absent du JSON bloque tous les résultats. |
| B10 | ◐ **En partie corrigé en v7.3.0** : le montant vient des freebets des sites (priorité 1, à défaut 2), plus du mode simple ; les paris restent tous traités comme freebets sans site en priorité 1. **Freebet en mode avancé sans site en priorité 1** : tous les paris sont traités comme des freebets, y compris sur des sites en priorité 3 ou sans freebet. Le montant total vient du mode simple caché. | [engine.ts:816](src/engine.ts#L816), [engine.ts:825](src/engine.ts#L825) | Les résultats supposent des freebets que l'utilisateur n'a pas. |
| B11 | **Aucun plafond sur la mise freebet.** Avec « Mise min. par pari » ou « Profit », le total freebet peut dépasser le freebet disponible. | [engine.ts:828-840](src/engine.ts#L828-L840) | Le calculateur propose plus de freebet que disponible. |

### Bugs d'affichage

| # | Problème | Où |
|---|---|---|
| B5 | ✅ **Corrigé en v7.2.4.** **Barre de progression fausse.** Chaque worker annonce le total global au lieu de sa part. Avec 8 workers, la barre plafonne vers 16 %, le compteur affiche 8 fois trop de combinaisons, et la progression retombe à 0/0 en séquentiel. | [engine.ts:1182](src/engine.ts#L1182), [app.ts:1132](src/app.ts#L1132) |
| B6 | ✅ **Corrigé en v7.2.4.** **Couleur du Taux toujours verte en Cash.** Le seuil attend un taux négatif (−3 %), alors que le taux affiché est un TRJ d'environ 95 %. | [app.ts:95](src/app.ts#L95) |
| B9 | ✅ **Corrigé en v7.2.4** (renommé « Gain », freebet corrigé aussi). **« Profit » faux pour un Lay** dans le détail : il affiche `mise × cote`. Ailleurs, ce « Profit » est en fait le retour brut. | [app.ts:327](src/app.ts#L327) |

### Bugs mineurs

✅ **Tous corrigés en v7.2.5.**

- **Apostrophe non échappée** : `esc()` ne la traite pas, donc un nom de site contenant `'` casse les `onclick`.
- **Montant à 0 ou vide** : il est remplacé par 10 € sans prévenir.
- **Plantage d'un worker** : l'écran de calcul se ferme sans aucun message d'erreur.
- **Fichier de debug** : la version `6.0.0` y est écrite en dur.
- **Annulation dans le worker** : le drapeau `cancelled` ne sert jamais, car le worker est arrêté directement.

---

## 3. Fonctionnalités incomplètes ou peu logiques

### Mode avancé

| # | Problème |
|---|---|
| F1 | ✅ **Corrigé en v7.3.0** : réglages tirés des freebets et des missions, sans boost. **Les réglages cachés du mode simple restent utilisés** : montant, mode de montant, objectif, cote min., cote min. par sélection et boost (dont le site reste le site principal du mode simple) ([app.ts:199-218](src/app.ts#L199-L218)). |
| F2 | ✅ **Corrigé en v7.3.0** (avec F1) : objectif commun des missions de référence, « Miser » s'ils diffèrent. **Objectif d'une mission jamais lu** par le moteur. |
| F3 | ✅ **Corrigé en v7.3.0** (avec F1) : chaque mission de référence fixe une contrainte, la plus exigeante fixe les mises (simultané Cash et séquentiel Cash Gagner / Perdre ; séquentiel Miser : cf. F9). **Montant d'une mission** : il ne fait que filtrer les résultats, il ne fixe pas les mises. |
| F4 | ✅ **Corrigé en v7.5.0 en simultané** (meilleur taux de conversion global ; séquentiel à faire). **Priorité 2 (« Pour compléter »)** : inutilisée en simultané dès qu'un site est en priorité 1. |
| F5 | ✅ **Corrigé en v7.6.0 en simultané** : chaque freebet joué en entier, une issue peut être répartie entre plusieurs sites (programme linéaire). Reste : priorité 2 en cash seulement dans ce cas, séquentiel. **Plusieurs sites en priorité 1** : la répartition des freebets suit les cotes, sans viser le freebet de chaque site, puis chaque site doit atteindre 98 %. L'exemple de la spécification (A à 10 €, B à 15 €) ne donne presque jamais de résultat. |
| F6 | ✅ **Corrigé en v7.6.1** : le site devient obligatoire (au moins un pari cash, pas d'uni-site avec deux sites obligatoires). **Mission obligatoire en Freebet** : elle ne rend pas le site obligatoire, contrairement à la spécification. Elle reste pourtant exigée, ce qui élimine des résultats sans explication. |
| F7 | ✅ **Corrigé en v7.6.2** : seuls les paris cash valident une mission ; mission sur un site en priorité 1 = un de ses paris joué en cash (simultané). **Missions et freebets** : un pari freebet peut valider une mission, alors que la spécification dit qu'une mission se fait toujours en Cash. |

### « Profit net min. »

✅ **F8 corrigé en v7.7.0** : définition de la spécification partout (gain net de chaque pari du site principal ≥ montant, le plus petit fixe les mises).

**F8** : son sens change selon la méthode, et aucune version ne correspond à la spécification (« profit net minimum de chaque pari sur le site principal ») :

| Méthode | Comportement actuel |
|---|---|
| Cash simultané | Vise une **perte totale égale au montant** : 10 € donnent environ 200 € misés pour 10 € de perte. |
| Freebet | Profit total au moins égal au montant. |
| Séquentiel « Gagner » | Profit net du pari principal égal au montant. |

### Séquentiel

| # | Problème |
|---|---|
| F9 | ✅ **Corrigé en v7.7.1** : mode de montant appliqué en séquentiel Cash « Miser » et en Freebet. **Mode de montant ignoré** en Freebet et en Cash « Miser » : la mise principale vaut toujours le montant saisi (en Freebet : le freebet du site depuis la v7.2.3). |
| F10 | ✅ **Corrigé en v7.4.1** : cote min. sur la cote du combiné en séquentiel ; v7.8.0 : aussi sur les couvertures placées sur le site du combiné, comme en simultané. **Cote min. appliquée à chaque sélection** et non à la cote combinée ([engine.ts:241](src/engine.ts#L241)), contrairement au simultané. |
| F11 | ✅ **Corrigé en v7.8.0** : combinés séquentiels de 2 à 5 sélections ; branche « 1 sélection » supprimée (un simple est du simultané). **2 ou 3 sélections seulement** : 4 et 5 sont ignorées, et la branche « 1 sélection » ne s'exécute jamais. |
| F12 | ✅ **Corrigé en v7.9.0** : couverture répartie sur plusieurs issues et plusieurs combinés (1 ou 2 issues jouées par match). **Couvertures limitées aux règles à 2 issues** : les exemples 1 à 3 de la spécification ne sont pas gérés (M1 B et M1 C couverts séparément, couverture combinée). |
| F13 | ✅ **Corrigé en v7.9.1** : en séquentiel, le combiné est le pari boosté (seulement des résultats boostés, profit sans boost pour comparer). Corrigé aussi : mises négatives en « Perdre » avec deux issues jouées (v7.9.0), et écart d'arrondi en « Perdre » (combiné gagnant ≠ 0 de quelques centimes). **Boost non géré** : quand un boost est actif, le séquentiel sort quand même des résultats non boostés. |
| F14 | ✅ **Corrigé en v7.10.0** : écart = durée jusqu'au résultat du match précédent (sport, 1re mi-temps) + marge, table `assets/sport-durations.json` personnalisable (roue crantée) ; matchs sans date signalés. **Écart minimum de 90 min entre deux matchs, en dur** : pensé pour le foot. Les matchs sans date sont écartés sans message. |

### Asymétrique et Asym. léger

| # | Problème |
|---|---|
| F15 | ✅ **Corrigé en v7.11.0** : ancien « asymétrique » supprimé (100 % de ses résultats étaient des doublons de l'asym. léger). **Doublons** : l'asymétrique (une issue en simple, les autres en combiné) est un cas particulier de l'asym. léger. Sur les ensembles de couverture à 2 issues, les deux méthodes sont identiques. Les mêmes combinaisons sortent donc deux fois, sous deux étiquettes. |
| F16 | ✅ **Corrigé en v7.11.0** : asymétrique de la spécification (ensemble de couverture propre à chaque issue de l'ancre). **Le vrai asymétrique de la spécification n'est pas produit** : un ensemble de couverture différent pour le 2e match selon la branche du 1er. Le code réutilise le même ensemble pour toutes les branches. |

### Dédoublonnage

**F17** : ✅ **Tranché en v7.11.0** : toutes les variantes sont gardées (choix assumé, notamment pour les filtres de Cotorico) ; c'est la documentation qui était fausse (architecture.md, section 4.4 réécrite, et 4.5 sur un cache qui n'existe plus).
- **Ce qu'annonce la documentation** : un résultat par combinaison de matchs.
- **Ce que fait le code** : un résultat par structure, méthode et site ([engine.ts:1227](src/engine.ts#L1227)).
- **Conséquence** : des volumes énormes, par exemple environ 176 000 résultats pour 94 matchs.

---

## 4. Calculs à valider

| # | Point |
|---|---|
| C1 | ✅ **Corrigé en v7.12.0** : chaque couverture rembourse les combinés et les couvertures précédentes, `C_i = (S + Σ_{j<i} C_j) / (E_i − 1)` ; toute couverture gagnante donne 0 €, la seule perte est sur le combiné gagnant (plus grande en moyenne : −9,08 € → −13,19 € sur le fichier du 13/11, car les couvertures 2+ ne sous-remboursent plus). **Séquentiel Cash « Gagner »** : le commentaire promet un résultat nul quand une couverture gagne. Ce n'est vrai que pour la 1re couverture ([engine.ts:1600](src/engine.ts#L1600)). |
| C2 | ✅ **Corrigé en v7.12.0** : le pire cas ne retire plus que les couvertures précédentes (profit affiché moyen −242,36 € → −193,45 € sur les 6 897 résultats du fichier du 13/11). **Séquentiel Cash « Perdre »** : le pire cas retire aussi les couvertures suivantes, qui ne sont pourtant jamais placées si une couverture précédente gagne ([engine.ts:1676](src/engine.ts#L1676)). La perte affichée est donc trop pessimiste. |
| C3 | ✅ **Corrigé en v7.13.0** : un Lay n'est plus soumis aux cotes min. / max. et ne compte pour aucune mission (il ne sert qu'à couvrir ; pas de mission sur les exchanges). Avant, la cote Lay brute était comparée, à l'envers du risque (cote min. 2 : Lay à 5 accepté, Lay à 1,5 refusé). **Cote min. sur un Lay** : elle est comparée à la cote Lay brute. Le filtre a-t-il un sens pour un Lay ? |
| C4 | ✅ **Corrigé en v7.14.0** : cote brute partout (cotes min. / max. et cote min. par sélection, globales et de mission). L'écart ne jouait que sur un exchange, et a révélé le vrai bug : le séquentiel plaçait des combinés sur un exchange (Cash sans mission : 11 111 résultats impossibles sur 27 458 dans le fichier du 13/11, sur PIWIx), désormais écartés comme en simultané. **Bases de comparaison différentes** : la cote min. par sélection des missions utilise la cote nette, la cote min. utilise la cote brute. |
| C5 | ✅ **Sans objet depuis v7.13.0** (C3) : un Lay ne compte plus pour une mission. **Mission « Mise min. » sur un Lay** : la référence est la mise Lay, et non la liability. |
| C6 | ✅ **Corrigé en v7.15.0** : deux notes par match, uni-site et multi-sites (chaque issue sur un site obligatoire ou sur le meilleur autre bookmaker), 30 matchs pris alternativement dans les deux classements. Sans effet avec un seul bookmaker (fichier du 13/11 identique). Test sur le fichier du 24/05 avec un second bookmaker fictif (cotes ±4 %), combinés de 2 en Freebet : meilleur taux 68,4 % → 79,8 %, moyenne du top 50 66,1 % → 76,6 % ; Cash inchangé. **Choix des 30 meilleurs matchs** : ils sont notés en uni-site sur les sites obligatoires seulement. Un match intéressant uniquement en multi-sites peut ne jamais être combiné. |
| C7 | ✅ **Fermé, pas un bug** : le montant d'une mission étant fixé, le tri par profit donne la mission au moindre coût (fichier du 13/11 : en tête −0,84 € à 93,3 %, contre −4,70 € pour le meilleur taux, 96,2 %, avec 125 € engagés). Seule une mission de volume (« miser X € au total ») justifierait un tri par coût par € misé : pas de cas connu. Expliqué dans informations.md (Taux). **Tri par profit absolu** : avec « Mise min. par pari », les petites mises remontent mécaniquement. |
| C8 | ✅ **Fermé, choix assumé** : le Magotculteur utilise les données fournies telles quelles, sans les trier ; c'est à l'utilisateur de faire attention lors de l'extraction (documenté dans informations.md, Données JSON). **Fraîcheur des cotes** : le moteur n'écarte pas les matchs déjà commencés. |
| C9 | ✅ **Corrigé en v7.16.0** : sélections préparées une fois par placement coché (uni : toutes les couvertures sur le site du combiné ; multi : toutes ailleurs), jamais mélangées. Fichier du 13/11, les deux cochés : 7 788 → 19 357 résultats en Freebet (les 11 569 uni-site n'étaient plus produits) ; fichier à deux bookmakers : 5 827 résultats mélangés sur 7 837 avant, 0 après. Une seule case cochée : résultats identiques. **Séquentiel Uni / Multi** (relevé en écrivant D2) : la spécification veut, en multi-sites, toutes les couvertures hors du site du combiné, et en uni-site toutes dessus. Avec les deux cochés, le moteur choisit le meilleur site de chaque couverture : un même résultat peut mêler couvertures sur le site du combiné et ailleurs (étiqueté multi), et il n'y a jamais deux variantes uni / multi d'un même combiné ([engine.ts:217](src/engine.ts#L217)). |

---

## 5. Dette technique et documentation

| # | Point |
|---|---|
| D1 | ✅ **Corrigé** : architecture.md réécrit à jour de la v7.15.0 (pool de workers et protocole réels, `EngineOpts` complet, pipeline de `compute()`, simultané : matchs retenus, méthodes, placement, mises ; séquentiel ; API ; affichage ; commandes). **architecture.md est très en retard sur le moteur** : il cite `computeToutFB` / `computeMultiSite`, des « méthodes 1/2/4 », un seul worker, un cache `_allResults` et des `EngineOpts` qui n'existent plus. |
| D2 | ✅ **Corrigé** : notation expliquée, exemples à 3 matchs du séquentiel refaits (couvertures du 3e match ajoutées), séquentiel Multi rempli, séquentiel Asym. léger / Asym. marqués « non produit », exemples ajoutés pour les six variantes du simultané. **informations.md** : la plupart des sections d'exemples sont vides ; la partie « 3 events » reprend les exemples à 2 matchs ; les sections séquentiel Multi et Asym. sont vides. |
| D3 | ✅ **Corrigé** : `npm test` (node:test, ≈ 20 s), 13 scénarios (dont `cash-asym`, ajouté avec D6) sur des cotes figées (`tests/fixtures/`), 157 tests : invariants (résultat de chaque issue / déroulement conforme à l'objectif, missions, cotes, exchanges, Lay, placement, freebets, boost, découpage en parts) et instantanés des résultats (`npm run test:update`). Vérifié : l'ancienne formule « Gagner » (avant C1) est détectée. Cf. architecture.md, 6. Tests. **Aucun test automatisé du moteur**, alors que l'API et les fichiers de debug fourniraient facilement des cas de non-régression. |
| D4 | ✅ **Corrigé en v7.17.0** : covering sets mis en cache (une fois par match et par calcul, ensembles gelés) ; en plus, clé de dédoublonnage du symétrique calculée seulement s'il y a des résultats, et rien de construit quand le symétrique est décoché. Résultats identiques (instantanés des tests). Fichier du 13/11, Freebet : simples + combinés de 2 0,7 → 0,2 s ; combinés de 2, toutes méthodes 1,4 → 0,6 s ; combinés de 3, toutes méthodes 21,5 → 15,9 s ; scénarios des tests à 3 matchs 3,5–3,9 → 2,2–2,7 s, `npm test` 38 → 19 s. Reste (cf. D6) : la présélection de l'asym. léger et `legGroupInfo`. **Performance** : `getCoverSets` n'est jamais mis en cache et se recalcule des milliers de fois par match. |
| D5 | ✅ **Corrigé en v7.17.1** : supprimés le tableau `results` toujours vide de `computeSimult` (et celui de `compute`), le paramètre `coteMinPerSel` de `legGroupInfo` / `legGroupOdds` (12 appels) et `opts` de `comboSideOdds`, la variable `B` du séquentiel, les imports inutilisés du moteur, `formatGap`, `resultOddsRange` et `resultAllOdds` (interface), le type `LegWithCover` et le type de couverture `'dc'` jamais produit. Vérifié par `tsc --noUnusedLocals --noUnusedParameters` (plus rien), tests et builds identiques. **Code mort** : le tableau `results` de `computeSimult` et le paramètre `coteMinPerSel` de `legGroupInfo` (l'annulation dans le worker a été retirée en v7.2.5). |
| D6 | ✅ **Corrigé en v7.18.0** : présélection de l'asym. léger sans construire les variantes (notes des paris élémentaires calculées une fois, additionnées dans le même ordre : notes identiques au bit près, seules les 20 retenues sont construites) ; `legGroupInfo` sans allocation. Le cache des cotes de groupe prévu a été essayé puis écarté : il ralentissait le symétrique de 25 % (chaque groupe n'y sert qu'une ou deux fois). Fichier du 13/11 : combinés de 3, toutes méthodes 15,7 → 7,6 s ; scénarios symétriques à 3 matchs 2,0–2,2 → 1,7–1,9 s ; `npm test` 19 → 17 s. Résultats identiques (instantanés, comparaison complète ancien / nouveau en Freebet et en Cash, trois modes de montant) ; nouveau scénario de test `cash-asym`. **Performance, suite de D4** (profilage, combinés de 3, toutes méthodes, 16 s) : l'asym. léger construit et note toutes ses variantes avant d'en garder 20 (`buildAsymLightLegs`, `scoreLegsArray`, environ 45 % du temps) ; `legGroupInfo` (cote d'un groupe sur un site) est recalculée pour chaque répartition de sites (environ 20 %). Pistes : noter les variantes sans les construire, cache des cotes de groupe par calcul. |

---

## 6. Questions ouvertes

Mise à jour le 29/11/2026 (v7.18.0).

### 6.1 Encore ouvertes

1. **Plafond du freebet** (B11). En Freebet, avec « Mise min. par pari », « Profit net min. » ou « Profit brut », le moteur relève les mises freebet jusqu'à ce que le montant soit atteint, au-delà du freebet disponible ([engine.ts:1065](src/engine.ts#L1065), et en séquentiel [engine.ts:2182](src/engine.ts#L2182)). Ce cas ne se présente qu'en mode simple : le mode avancé est toujours en « Mise totale ».
   - Soit **plafonner** au freebet disponible : un résultat qui ne peut pas atteindre le montant avec ce freebet est écarté.
   - Soit **garder** le relèvement, si ces modes servent à dire « chaque pari freebet doit faire au moins X € », quel que soit le total.
2. **Freebet en mode avancé sans site en priorité 1** (reste de B10). Le montant vient bien des freebets en priorité 2, mais tous les paris sont alors traités comme des freebets, y compris sur des sites sans freebet ([engine.ts:1040](src/engine.ts#L1040)).
   - Soit les **sites en priorité 2 jouent comme la priorité 1** quand il n'y en a aucune : freebet sur ces sites, cash ailleurs.
   - Soit **pas de calcul**, avec un message : « Mettez au moins un site en priorité 1 ».
3. **Priorité 2 en séquentiel, et avec plusieurs sites en priorité 1** (restes de F4 et F5). En simultané, une couverture peut passer en freebet sur un site en priorité 2 (F4). Ce n'est fait ni en séquentiel, ni quand plusieurs sites sont en priorité 1 (programme linéaire, F5) : la priorité 2 y reste en cash. Le séquentiel ne gère pas non plus plusieurs sites en priorité 1. Faut-il les ajouter ?
4. **Volume de résultats avec plusieurs bookmakers.** Avec deux bookmakers et des combinés de 3, le calcul produit des millions de variantes et sature la mémoire. On garde toutes les variantes depuis F17, pour les filtres de Cotorico. Faut-il une limite, par exemple les N meilleures variantes par combinaison de matchs, ou un plafond global avec un message ? Ou est-ce un cas que tu ne rencontres pas ?

### 6.2 Tranchées

| # | Question | Décision | Version |
|---|---|---|---|
| F8 | « Profit net min. » : profit de chaque pari du site principal, ou perte totale cible ? | Profit de chaque pari du site principal (spécification). | v7.7.0 |
| F1, F2, F3 | Mode avancé : le montant d'une mission fixe-t-il les mises ? Quel objectif, quelle cote min. avec plusieurs sites à missions ? | Chaque mission de référence fixe une contrainte de montant, la plus exigeante l'emporte ; objectif commun des missions, « Miser » s'ils diffèrent ; cote min. propre à chaque mission ; pas de boost. | v7.3.0 |
| F5 | Plusieurs sites en priorité 1 : répartir les freebets site par site ? | Oui : chaque freebet joué en entier, une issue peut être répartie entre plusieurs sites (programme linéaire). | v7.6.0 |
| F4 | Priorité 2 quand un site est en priorité 1 ? | Une couverture passe en freebet sur un site en priorité 2 si le taux de conversion global s'améliore (simultané ; reste : question 3). | v7.5.0 |
| F6, F7 | Missions en Freebet : un pari freebet peut-il valider une mission ? | Non : seuls les paris cash valident une mission ; un site à mission obligatoire reçoit au moins un pari cash. | v7.6.1, v7.6.2 |
| F11, F12 | Séquentiel : couvertures sur marchés à 3 issues, couvertures combinées, combinés de 4 ou 5 ? | Faits : une ou deux issues jouées, couvertures réparties, combinés de 2 à 5. | v7.8.0, v7.9.0 |
| F14 | Écart entre deux matchs du séquentiel : réglable, ou adapté au sport ? | Durée par sport et par période, personnalisable (roue crantée). | v7.10.0 |
| F15, F16 | Asymétrique / Asym. léger : fusionner, ou vrai asymétrique ? | Vrai asymétrique de la spécification ; l'ancien, doublon de l'asym. léger, supprimé. | v7.11.0 |
| F17 | Dédoublonnage : un résultat par combinaison de matchs, ou toutes les variantes ? | Toutes les variantes (filtres de Cotorico). | v7.11.0 |
| C1, C2 | Séquentiel Gagner / Perdre : couvertures toutes placées d'avance, ou déroulement réel ? | Déroulement réel. | v7.12.0 |
| C3, C5 | Cote min. sur un Lay ? | Un Lay ne sert qu'à couvrir : ni cote min. / max., ni mission (pas de mission sur les exchanges). | v7.13.0 |
| C4 | Cote nette ou brute pour les filtres ? | Cote brute partout ; pas de combiné sur un exchange. | v7.14.0 |
| C7 | Trier par profit ou par taux en Cash ? | Par profit : la mission au moindre coût (pas de mission de volume). | — |
| C8 | Écarter les matchs déjà commencés ? | Non : les données sont utilisées telles quelles, c'est à l'utilisateur de faire attention lors de l'extraction. | — |
| C9 | Séquentiel avec uni-site et multi-sites cochés ? | Deux variantes séparées, jamais mélangées. | v7.16.0 |

---

## 7. Ordre de correction proposé

1. ~~**B7 et B8** : sauvegarder le mode avancé, relire le site principal et nettoyer les anciens sites.~~ Fait en v7.2.3.
2. ~~**B1** : comparer les montants avec une petite tolérance.~~ Fait en v7.2.1.
3. ~~**B2 et B3** : corrections simples, sans ambiguïté.~~ Fait en v7.2.2.
4. ~~**B5, B6 et B9** : affichage.~~ Fait en v7.2.4.
5. **Mode avancé** (~~B4~~ fait en v7.2.3, ~~F1 à F3~~ faits en v7.3.0, ~~F4 à F7~~ faits en v7.5.0 à v7.6.2) : reste B10 et B11, une fois les questions 1 et 2 de la section 6 tranchées.
