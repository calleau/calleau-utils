# Informations du calculateur Magoculteur
Le but de ce calculateur est double :
Pouvoir permettre de convertir des Freebets et pouvoir effectuer des mises en cash pour remplir des missions sur certains bookmakers. 
Dans tous les cas le calculateur doit générer un liste de covering set en ayant calculé la perte sur la mise totale initiale.

Pour cela il faut pouvoir te baser sur les règles de coverage. Celle-ci sont listées dans coverage-rules.json et doivent être dynamiques si l'on update le fichier.
Chaque règle de coverage contient deux informations primordiales : 
1. Le nombre d'issues requises pour couvrir completement les paris
2. Les différentes issues qui forment une même couverture.

## Lexique
Voici le lexique à utiliser dans tout le calculateur : 
- Leg : Une séléction individuelle. Un event + une issue.
- Marché : Type de pari proposé sur un match. Ex : 1X2, Double Chance, BTTS, Asian Handicap, Total Buts, Mi-temps / Fin de match (HT/FT), 1X2 d'une mi-temps seule (1X2 MT1, 1X2 MT2). Rugby (v7.23.0) : Total points, Total essais, totaux d'une équipe (Total points équipe 1…), Écart de points (handicap « 1 (-27,5) » / « 2 (+27,5) »), 1ère équipe à 10 points (1 / Aucune / 2). Tirs au football (v7.35.0, Betxtractor-3000 ≥ 0.65.0) : 1X2 Tirs et 1X2 Tirs cadrés (qui fera le plus de tirs : 1 / X / 2), Total tirs, Total tirs cadrés et leurs totaux par équipe ; Betclic, Winamax et Unibet comptent les prolongations, mais leurs statistiques officielles peuvent différer. Golf (v7.25.0) : Vainqueur d'un tournoi (issue = golfeur), couvert seulement par le Lay du même golfeur sur un exchange (PIWIx) : un Back chez un bookmaker + le Lay chez PIWIx (données de Betxtractor-3000 ≥ 0.43.0, qui réunit le tournoi et ses golfeurs d'un site à l'autre). Top 5, Top 10, Top 20 et Leader 1er tour (v7.26.0, Betxtractor-3000 ≥ 0.47.0) : même couverture, Back du golfeur chez un bookmaker + Lay du même golfeur chez PIWIx ; plusieurs golfeurs gagnent un Top, il n'est donc jamais couvert en Back seul. Égalités : Betclic, Unibet et PMU paient au moins comme le prorata de PIWIx ; Winamax divise la cote par le nombre d'ex-æquo sans tenir compte des places restantes, une couverture Winamax d'un Top peut donc perdre en cas d'égalité sur les dernières places.
- Issue : Résultat possible dans un marché. Ex : 1, X, 2, 1X, Oui, Non, Over 2,5.
- Pari : Un pari à une mise, une cote, et au moins un leg.
    - Simple : Un pari placé sur un seul leg.
    - Combiné : Un pari placé sur deux legs d'events différents.
    - Séléction : Un leg qui fait parti d'un combiné.
- Event : Le plus souvent, un match qui affronte deux opposants, mais peut aussi se faire affronter plus que deux opposants dans le cas de courses ou de competitions.
- Competition : Un tournoi, une ligue, une coupe ou toute autre "competition" qui fait affronter des équipes sur plusieurs events.
- Freebet : Mise offerte par un bookmaker. La mise elle-même n'est pas rendue si le pari gagne seul le gain net est versé.
- Cash : Mise en argent réel. La mise est rendue en cas de gain
- Mise : Montant placé sur un pari.
- Back : Pari classique : on mise sur la réalisation d'une issue. Si elle arrive, on gagne mise × (cote - 1).
- Lay : Pari inverse sur une plateforme d'échange (Betfair, Smarkets…) : on joue contre une issue. On encaisse une prime si elle n'arrive pas, mais on paye la liability si elle arrive.
- Liability : Sur un Lay, somme bloquée en garantie = mise × (cote brute - 1). Perdue si l'issue arrive.
- Couverture : Pari adverse placé pour neutraliser une perte potentielle sur le Back principal.
- Covering set : Ensembles de paris placés sur les différentes issues, qui, ensemble, couvre toutes les possibilités d'un event.
- Perte : {Mise totale du covering set} - {Gain}
- Gain : Correspond pour un pari à {Cote} * {Mise}. Aussi appelé profit brut.
- Profit brut : Correspond au Gain.
- Profit net : Correspond pour un pari à {Gain} - {Mise}.

### Type de paris
Dans un covering set il peut y avoir deux types de paris, les paris principaux et les paris de couvertures.
Un pari principal est un pari qui remplis le but principal recherché (placer un pari en freebets ou remplir une mission)
Un pari de couverture est un pari qui permet d'équilibrer les pertes mais qui ne remplissent pas directement le but principal. Par ex :
- Dans un pari pour convertir des freebets sans missions, c'est un pari en Cash, puisqu'il ne place pas directement des freebets, mais couvre les issues
- Dans un pari pour réaliser une mission, c'est un pari qui ne réalisera pas direcement la mission
    - Pour une mission de mise, un pari hors du site en question
    - Pour une mission de gagner, un pari qui est sur un autre site simplement pour couvrir les issues et qui remboursera la mise initiale si elle ne se réalise pas.

## Paramètres
Les paramètres sont visiuellement divisés en trois parties distincts.
1. Données JSON
2. Type de mise
3. Sites
4. Calculateur

### Données JSON
Permet d'insérer les données JSON.
Contient un grand text area qui contient le JSON et un bouton "Coller" qui colle automatiquement le contenu de notre presse-papié dans le texte area.
Accepte aussi le fichier téléchargé depuis Betxtractor-3000 (seules les cotes au format du Tableau sont utilisées). Ouvert par le bouton « Ouvrir dans le Magotculteur » de Betxtractor-3000, il reçoit directement les cotes (sans presse-papier) ; une ligne sous la zone indique la réception.
Les données fournies sont utilisées telles quelles : le Magotculteur ne les trie pas (matchs déjà commencés, cotes anciennes…). C'est à l'utilisateur d'y faire attention lors de l'extraction.

### Type de mise
Selecteur (radio-group boutons)
"Freebet" ou "Cash"
Chaque bouton doit être de sa couleur.

### Sites
Les paramètres de sites ont deux modes. Un mode simple et un mode avancé.
Par défaut on se trouve dans le mode simple et une checkbox permet de cocher ou non le mode avancé.
Si l'on séléctionne le mode avancé, les paramètres du mode simple ne sont plus visibles, mais les valeurs séléctionnées doivent toujours être stockées pour pouvoir les réafficher si la mode avancé est décoché.

#### Mode simple
Dans le mode simple il n'y a que les paramètres suivants. Ces paramètres n'apparaissent que dans le mode simple et sont remplacés si le mode avancé est activé.
- "Site principal"
- "Montant misé"
- "Objectif"
- "Cote minimum"
- "Cote minimum par séléction"

##### Site principal
Selecteur (radio-group boutons)
Contient tous les sites présents dans le JSON.
Couleurs des sites (v7.26.1), comme la page de récupération de Betxtractor-3000 : un bouton inactif est neutre avec une pastille à la couleur du site ; le site choisi est plein aux couleurs du site (fond et texte de `theme.css`), avec une coche et un halo.

##### Montant misé
Selecteur (radio-group boutons)
Quatres options "Mise totale", "Mise minimale par pari", "Profit net minimum" ou "Profit brut"
Un montant vide, nul ou négatif est signalé en rouge et bloque le calcul (le dernier montant valide est conservé).

###### Mise totale
Si le type de mise est Freebet, l'option s'appelle alors "Mise fb totale" et corresponds au montant totale de tout les paris en Freebet qui doivent être placé, cela ne doit pas prendre en compte les mises en Cash.
Si le type de mise est Cash, l'option s'appelle alors "Mise totale" et corresponds au montant totale de toutes les mises (liability inclus) qui doivent être placé.

###### Mise minimale par pari
Si le type de mise est Freebet, l'option s'appelle alors "Mise fb minimale par pari" et corresponds au montant minimum de la mise de chaque pari en freebet d'un covering set placé sur le site principal séléctionné, les paris en Cash n'ont pas besoin de respecter ce critère.
Si le type de mise est Cash, l'option s'appelle alors "Mise minimale par pari" et corresponds au montant minimum de la mise de chaque pari d'un covering set placé sur le site principal séléctionné.

###### Profit net minimum
Le profit net (gain - mise) minimum de tous les paris d'un covering set placé sur le site principal doit alors être du montant indiqué.
Concrètement : pour chaque pari du site principal, le gain net s'il gagne (mise × (cote − 1) ; Lay : mise × (1 − commission)) atteint le montant, et le plus petit de ces gains fixe les mises (simultané et séquentiel, tous objectifs). En Freebet, le gain net d'un freebet gagnant est le même pour tous les paris freebet.

###### Profit brut
Le profit brut (gain d'un pari) de tous les paris d'un covering set placé sur le site principal doit alors être du montant indiqué.

##### Objectif
Si type de mise est Cash, sinon si c'est Freebet le paramètre n'est pas disponible.
Selecteur (radio-group boutons)
Trois options "Gagner", "Miser" ou "Perdre"
Corresponds à l'objectif principal du covering set.

###### Gagner
Indique que dans un covering set, tous les paris qui sont placés hors du site principal doivent rembourser la mise totale placée. La perte doit seulement être sur les paris du site principal.

###### Miser
Indique que la perte doit être équilibrée entre tous les paris placés, qu'ils soient sur le site principal ou non.

###### Perde
Indique que dans un covering set, tous les paris qui sont placés sur le site principal doivent rembourser la mise totale placée. La perte doit seulement être sur les paris placés hors du site principal.

##### Cote minimum
Corresponds à la côte minimum des paris qui sont placé sur le site principal.
Pour un combiné, c'est la cote du combiné qui est comparée, en simultané comme en séquentiel (la « Cote minimum par séléction » porte sur chaque match).
Un Lay n'y est jamais soumis (ni à la cote maximum) et ne compte pour aucune mission : il ne sert qu'à couvrir (il n'y a pas de mission sur les exchanges).
Cote comparée : la cote brute, celle affichée (avant commission d'un exchange), pour la cote minimum, la cote maximum et la cote minimum par séléction, globales comme de mission.

##### Cote minimum par séléction
Corresponds à la côte minimum par séléction des paris qui sont placé sur le site principal.
Un exchange ne propose pas de combinés : aucun combiné n'y est placé, en simultané comme en séquentiel (il reste utilisable pour les couvertures).


#### Mode avancé
Dans le mode avancé, les paramètres sont liés spécifiquement aux différents sites qui sont présents dans le JSON.
Les paramètres de chaque site sont mémorisés dans le navigateur (comme le site principal du mode simple) et retrouvés au rechargement ou dans un nouvel onglet. Seuls les sites du JSON chargé sont affichés et pris en compte dans le calcul ; la configuration d'un site absent est conservée et réapparaît quand il revient dans un JSON.
Pour chaque site les paramètres suivants sont disponibles.
En mode Freebet les paramètres suivants sont accessibles : 
- Freebet disponible
- Priorité d'utilisation des freebets
- Ajouter une mission

En mode Cash les paramètres suivants sont accessibles : 
- Ajouter une mission

Les réglages du mode simple (montant, objectif, cotes minimum, boost) ne sont pas utilisés en mode avancé. Ils sont remplacés par :
- Freebet : le montant est le total des freebets des sites en priorité 1 (à défaut en priorité 2). Sans freebet disponible, le calcul est bloqué avec un message.
- Cash : les missions obligatoires servent de référence (à défaut les optionnelles). Chacune impose son montant (mise minimale sur les paris de son site, profit net ou profit brut) : toutes doivent être respectées, la plus exigeante fixe les mises. L'objectif est celui des missions ; s'ils diffèrent, l'objectif « Miser » est utilisé et un message le signale. Sans mission avec un montant, le calcul est bloqué avec un message.
- Cotes minimum : celles de chaque mission, contrôlées mission par mission (pas de filtre global).
- Boost : non disponible en mode avancé.

##### Freebet disponible
Si type de mise est Freebet, sinon si c'est Cash le paramètre n'est pas disponible.
Corresponds au montant des freebets disponible par l'utilisateur sur le site en question.
En séquentiel, c'est la mise freebet du combiné placé sur ce site.

##### Priorité d'utilisation des freebets
Si type de mise est Freebet, sinon si c'est Cash le paramètre n'est pas disponible.
Trois valeurs peuvent être séléctionnées ici
"1-Tout utiliser", indique que le montant de la cagnotte doit être totatelement utilisé (à 2% près du maximum) dans tous les covering sets proposés.
"2-Pour compléter", indique que le montant de cette cagnotte peut-etre utilisé si besoin pour compléter les covering sets proposés.
Le but est toujours le meilleur taux de conversion global : profit / (freebets en priorité 1 + freebets en priorité 2 utilisés). En simultané multi-sites, une couverture passe en freebet sur un site en priorité 2 seulement si elle améliore ce taux (son taux propre, (cote − 1) / cote de la couverture cash, dépasse le taux courant), sans dépasser le freebet disponible du site. Les mises restent fixées par les freebets en priorité 1. Pas encore géré en séquentiel.
"3-Ne pas utiliser", indique qu'aucun pari en freebet ne doit être proposé pour ce site. Fait fonctionnelement la même chose que d'avoir le montant de "Freebet disponible" du site à 0.

Ainsi si plusieurs sites sont en priorité 1, il faut proposer des covering set qui utilise l'entiereté de la cagnotte des deux sites.
Par exemple pour 
Site A : 10€ freebet · priorité 1
Site B : 15€ freebet · priorité 1
Site C : 25€ freebet · priorité 2
Il faudra ne proposer que : 
- un (ou plusieurs) paris freebet sur A totalisant au minimum 9,8€ et s'approchant au maximum de 10€
- un (ou plusieurs) paris freebet sur B totalisant au minimum 14,7€ et s'approchant au maximum de 15€
- pour couvir le reste des paris cash de nimporte quel site OU des paris freebet du site C

Mise en œuvre (simultané) : chaque freebet en priorité 1 est joué en entier (100 %). Pour y arriver, une même issue peut être jouée en freebet sur plusieurs sites en priorité 1, et complétée en cash sur un autre site ; toutes les issues rapportent le même montant. Le calculateur choisit la répartition qui donne le meilleur profit (programme linéaire par covering set). Forcément multi-sites : rien en uni-site. Limites actuelles : les sites en priorité 2 ne servent alors qu'en cash, et le séquentiel ne propose rien avec plusieurs sites en priorité 1.

##### Ajouter une mission
Pour chaque site, il est possible d'ajouter une (ou plusieurs) missions qui doivent être réalisées sur ce site.
Une mission ne peut toujours être fait que en Cash, mais une mission peut quand même être ajoutée sur une conversion de freebet pour essayer d'être réalisée en même temps que la conversion.
Un pari en freebet ne valide donc jamais une mission. Pour une mission sur un site en priorité 1 (où les paris sont en freebet), le calculateur joue un des paris de ce site en cash (simultané), en choisissant la variante au meilleur taux de conversion qui remplit les missions.
Quand on ajoute une mission pour un site les paramètres suivants sont remplissables : 
- Montant misé
- Objectif
- Cote minimum
- Cote minimum par séléction
- Paris (tous / paris perso, v7.28.0)
- Sélections min. par pari

##### Importance
Selecteur (radio-group boutons)
Chaque mission peut avoir deux niveaux d'importance :
"Obligatoire" et "Optionnelle"

###### Obligatoire
Indique que la mission doit forcément être prise en compte dans les calculs.
Si la mission n'est pas faisable dans le covering set alors il ne sera pas proposé

###### Optionnelle
Indique que qu'un covering set peut tout de même être proposé, même si il ne remplis pas la condition de la mission.

##### Montant misé
Selecteur (radio-group boutons)
Quatre options "Mise min." (mise minimale par pari), "Mise totale" (v7.28.0), "Profit net" (profit net minimum) ou "Profit brut"

###### Mise minimale par pari
Corresponds au montant minimum de la mise de chaque pari d'un covering set placé sur le site en question.
Si la mise n'est pas indiqué pour un site 

###### Mise totale (v7.28.0)
Le total des mises des paris placés sur le site qui remplissent les autres critères de la mission (cote minimum, paris perso…) doit atteindre le montant, **en une ou plusieurs fois** : plusieurs paris plus petits comptent ensemble. Les mises de ces paris principaux font exactement ce montant (contrainte de montant « mise totale » limitée au site).
Exemple : promo bet365 « miser 10 € en paris personnalisés de 3 sélections, cote 2 minimum, en une ou plusieurs fois » → mission bet365 obligatoire, Mise totale 10 €, Cote min. 2, Paris perso : BTTS & +4,5 (3,92 €) et BTTS & -4,5 (6,08 €) chez bet365, couverts par un Lay de BTTS Oui sur PIWIx.

###### Profit net minimum
Le profit net (gain - mise) minimum de tous les paris d'un covering set placé sur le site en question doit alors être du montant indiqué.

###### Profit brut
Le profit brut (gain d'un pari) de tous les paris d'un covering set placé sur le site en question doit alors être du montant indiqué.

##### Objectif
Si type de mise est Cash, sinon si c'est Freebet le paramètre n'est pas disponible.
Selecteur (radio-group boutons)
Trois options "Gagner", "Miser" ou "Perdre"
Corresponds à l'objectif principal du covering set.

###### Gagner
Indique que dans un covering set, tous les paris qui sont placés hors du site en question doivent rembourser la mise totale placée (à moins d'être lié à une autre mission). La perte doit seulement être sur les paris du site principal.

###### Miser
Indique que la perte doit être équilibrée entre tous les paris placés, qu'ils soient sur le site principal ou non.

###### Perde
Indique que dans un covering set, tous les paris qui sont placés sur le site principal doivent rembourser la mise totale placée. La perte doit seulement être sur les paris placés hors du site principal.

##### Cote minimum
Corresponds à la côte minimum des paris qui sont placé sur le site principal.

##### Cote minimum par séléction
Corresponds à la côte minimum par séléction des paris qui sont placé sur le site principal.

##### Paris (v7.28.0)
Selecteur (radio-group boutons) : "Tous" (défaut) ou "Paris perso".
"Paris perso" : seuls comptent pour la mission les paris dont toutes les sélections sont des **paris personnalisés**, c'est-à-dire des marchés combinés d'un même match, nommés « A & B » au format du Tableau (« BTTS & Total buts », « BTTS & DC », « 1X2 & BTTS »… : onglet « Pari personnalisé » de bet365 extrait par Betxtractor ≥ 7.4.50). Un pari perso est **une** sélection pour « Sélections min. par pari » (un seul match) : le nombre de sélections du pari perso (ex. 3 : Équipe 1 +0,5, Équipe 2 +0,5 et la 3ᵉ) est déjà dans sa construction.
Un pari sur un marché ordinaire du site n'est alors jamais principal pour cette mission (il peut servir de couverture).
Basket (v7.29.0) : le MyCombi Betclic « Combi_Vainqueur & Total points » (Betxtractor-3000 ≥ 0.58.0) est un pari perso ; « Vainqueur & Total points » ne l'est pas : ce nom ne désigne que les marchés tout faits (Betclic, Unibet, Winamax, Betify), qui servent de couverture.

##### Sélections min. par pari
Selecteur (radio-group boutons)
Options 1, 2, 3, + (appuyer sur plus affiche 3 chiffres de plus (4, 5, 6, +) et un autre plus). Une seule séléction possible.
Pour séléctionner le nombre minimum de sélections (matchs) qu'un pari placé sur ce site doit contenir pour compter pour cette mission (1 = les simples sont acceptés).
Libellé affiché : "Sélections min. par pari" (anciennement "Combinés min.", renommé car ambigu), avec une infobulle explicative.
Si la mission est obligatoire, tous les covering set proposés doivent avoir au moins un des paris qui respecte ce nombre.

### Paramètres généraux
#### Sélections par pari
Selecteur (radio-group boutons)
Libellé affiché : "Sélections par pari (plusieurs choix possibles)" (anciennement "Nb combinés à calculer", renommé car on le comprenait comme un nombre de paris combinés à générer). Une infobulle sur le libellé explique : "Nombre de matchs dans chaque pari : Simple = 1 match, 2 = combiné de 2 matchs, etc."
Options Simple (= 1 sélection), 2, 3, 4, 5. Chaque valeur correspond au nombre de sélections (legs) de chaque pari calculé.
On peut séléctionner chaque nombre individuellement (donc faire des combinaison tels que 1 et 5 ou 2,3,4)
Warning sur le 4 et 5 qui indiquent que si il y a une grosse d'events et de sites inclus dans la données, ça peut prendre énormement de temps à calculer.

#### Méthodes de placement
Des checkboxes indépendantes qui permettent d'activer/désactiver le calcul de certaines méthodes de placement.
Une roue crantée à droite du libellé ouvre les durées des matchs utilisées par le séquentiel (cf. Séquentiel).
- "Séquentiel" "Simultané"
- "Uni-site" "Multi-sites"
- "Symétrique" "Asym. léger" "Asymétrique"
- "Mission garantie" "Mission ou remboursé"
- "Issues max. à la mission par site" (champ numérique, cf. ci-dessous)

Quand "Sélections par pari" ne contient que la valeur Simple, les méthodes "Séquentiel/Simultané" et "Symétrique/Asym. léger/Asymétrique" sont automatiquement désactivées (grisées) et forcées à "Simult. + Sym." uniquement, les valeurs précédemment cochées sont restaurées dès qu'une autre valeur est ajoutée dans "Sélections par pari".

##### Mission garantie / Mission ou remboursé
Disponible seulement en Cash avec l'objectif "Gagner" ou "Perdre" (mode avancé : l'objectif retenu des missions, porté par une mission obligatoire). Sinon (Freebet, "Miser") la paire est grisée et les deux cases cochées : en "Miser", placer le pari suffit, la mission est toujours remplie. Le choix est conservé (navigateur) et retrouvé quand la paire redevient disponible. Au moins une case reste cochée : décocher la dernière coche l'autre.
- "Mission garantie" : quel que soit le résultat, la mission est validée. La perte est payée sur toutes les issues.
- "Mission ou remboursé" : selon le résultat, la mission est validée ou non. Quand elle ne l'est pas, tout est remboursé (0 €) : la perte n'est que sur les issues qui valident la mission.

Un pari placé sur le site de la mission qui en remplit les critères (cote min., sélections) n'a pas à porter la mission : il peut servir de simple couverture qui rembourse la mise totale, sans le montant de la mission. Le calculateur essaie donc aussi de passer en couverture les paris les mieux cotés du site (les nuls, par exemple), et garde la meilleure variante. Ex. Betclic seul, cote min. 2, mise min. 5 € : Perpignan / Clermont et Castres / Lyon, nuls à 22 et 31,9. Si tous les paris portent la mission, le combiné à 31,9 doit avoir 5 € et tout le reste suit : 191 € misés, -31,77 € (mission garantie). Avec les deux nuls en couverture (0,91 € et 0,63 €, remboursés s'ils passent), les trois autres paris à 5 € et plus : 20 € misés, -3,57 € (mission ou remboursé).

Une mission est garantie si, sur chaque issue (en séquentiel, chaque déroulement réel), toutes les missions obligatoires "Gagner" / "Perdre" sont validées, avec les critères de la mission (sélections min., cotes min., montant) :
- "Gagner" : un pari gagnant de l'issue remplit la mission. Une seule sélection gagnant par issue, cela revient à : tous les paris remplissent la mission (donc tous sur son site, en uni-site). Deux missions "Gagner" sur deux sites ne sont jamais garanties ensemble. En séquentiel uni-site, une couverture placée sur le site qui remplit la mission la valide aussi (pour 0 €).
- "Perdre" : un pari perdant de l'issue remplit la mission. Il suffit de deux paris qui la remplissent : quand l'un gagne, l'autre perd. Ex. 1X2, 1 et X sur le site, 2 ailleurs : si 1 ou X gagne, 0 € et l'autre a perdu ; si 2 gagne, la perte est là et les deux ont perdu. Garantie, en multi-sites.

Avec "Mission garantie" seule en "Gagner", un message sous le bouton Calculer signale qu'il faut l'uni-site (ou qu'aucun résultat n'est possible avec des missions "Gagner" sur plusieurs sites).

##### Issues max. à la mission par site (v7.24.0)
Champ numérique sous "Mission garantie" / "Mission ou remboursé", grisé (et ignoré) si "Mission ou remboursé" n'est pas disponible ou pas coché. Vide = pas de limite. Conservé dans le navigateur.
Certaines promos n'acceptent pas de paris sur plusieurs issues d'un même match. Ce paramètre limite, pour les résultats "Mission ou remboursé", le nombre d'issues (sélections différentes) jouées sur un même site avec un pari qui remplit une mission obligatoire "Gagner" / "Perdre" de ce site (critères de la mission : cote min., sélections min., montant). Au-delà, le résultat est écarté.
Ex. 1X2 avec mission OlyBet (cote min. 3) : Nul OlyBet 5 € + Extérieur OlyBet 5 € + Domicile PIWIx a 2 issues à la mission sur OlyBet, écarté avec un maximum de 1 ; Nul OlyBet 5 € + Nul PIWIx en Lay est gardé.
Les couvertures placées sur le site qui ne remplissent pas la mission (cote ou mise trop basse) ne comptent pas. Les résultats "Mission garantie" ne sont pas concernés.

#### Mises minimales (v7.24.0)
Case à cocher "Respecter les mises minimales des sites" (cochée par défaut), avec sous la case les minimums des sites du JSON (ex. "PIWIx : 7 €").
Certains sites imposent une mise minimale par pari (aujourd'hui PIWIx : 7 €). Chaque pari placé sur un site (principal ou couverture, freebet ou cash, Back ou Lay : la mise, pas la liability) doit alors miser au moins ce montant.
- Si un pari est en dessous, toutes les mises du résultat sont relevées du même facteur : mêmes rapports entre les paris (taux, objectif Gagner / Miser / Perdre inchangés), perte relevée en proportion. Ex. Nul OlyBet 5 € + Lay Nul PIWIx 5,15 € (-2,29 €) devient OlyBet 6,79 € + PIWIx 7 € (-3,11 €).
- Un complément au meilleur site sous le minimum (souvent quelques centimes) n'est pas relevé : le résultat est calculé sans complément.
- En mise totale ("Mise totale", "Mise fb totale", Freebet en mode avancé), les mises ne peuvent pas être relevées : le résultat est écarté.
Roue crantée à droite du libellé : un montant par site (sites du JSON, plus ceux qui ont un minimum par défaut ou modifié). Vide ou 0 = pas de minimum. Les défauts sont dans `assets/sites-informations.json` (clé `min_stake`) ; une valeur modifiée est gardée dans le navigateur, et le bouton "Valeurs par défaut" remet les défauts.

## Méthode de placement
### Timing
#### Séquentiel
Possible seulement si le covering set contient au moins un combiné sur au moins deux events.
Pour chaque match, une ou deux issues sont jouées et les autres issues de la règle de couverture sont couvertes, chacune sur son meilleur site (exemples ci-dessous) : deux issues jouées donnent plusieurs combinés, qui rapportent tous la même chose (exemples 2 à 4) ; plusieurs issues couvertes donnent une couverture répartie (exemples 1 et 5). Pour un même choix d'issues jouées, la couverture la moins chère est retenue ; deux issues jouées doivent valoir ensemble une cote supérieure à 1 (1 / Σ 1/cote). Pas de lien couv-seq pour ces deux formes (couv-seq ne gère qu'un combiné et une couverture par match).
Boost (Cash) : comme en simultané, seulement des résultats boostés. Le combiné est le pari boosté (cote 1 + (cote − 1) × (1 + boost %)) s'il est seul et placé sur le site du boost ; les couvertures sont dimensionnées sur la cote boostée, et le profit sans boost est donné pour comparer.
Combinés de 2 à 5 sélections (selon « Sélections par pari »), chaque match commençant une fois le résultat du précédent connu : coup d'envoi du précédent + durée jusqu'à son résultat (selon son sport, et « 1re mi-temps » si ses marchés joués sont de 1re mi-temps, ex. 1X2 MT1) + marge. Durées par défaut dans `assets/sport-durations.json` (foot : 115 min, 50 min pour la 1re mi-temps ; marge 10 min), personnalisables via la roue crantée de « Méthodes de placement » (sports, durées, marge, retour aux valeurs par défaut ; sauvegardé dans le navigateur). Les matchs sans date sont écartés du séquentiel, avec un message sous le bouton Calculer ; les cotes minimum et maximum portent sur la cote du combiné et sur les couvertures placées sur le même site. Le mode de montant (« Montant misé ») s'applique comme en simultané : en Cash, il fixe la mise du combiné (avec ses couvertures placées sur le même site) ; en Freebet, la mise du combiné est le freebet, relevée si le mode l'exige (mise min. par pari, profit net ou brut). Les couvertures du combiné sont alors placées séparément, dans l'ordre chronologique. Ces couvertures peuvent être un simple pari opposé comme un autre combiné ou un plusieurs paris. La principal différence avec le simultané est que les paris de couverture suivant ne sont placés que si la permiere couverture est perdante et que donc une partie du combiné est gagnant.
Cette méthode est le plus souvent utile pour placer des couvertures sur des sites ne permettant pas de placer des combinés (site d'exchanges par exemple). Mais elle doit tout de même être proposée pour des sites classiques.
Le calculateur permet alors de calculer à l'avance toutes les paris et leurs mises qui seront à placer. Le profit de tous les paris doit être égal (à moins d'indication contraire dans les missions).

#### Simultané
Tous les paris du covering set sont placés au même moment.

### Sites
Lors du placement des paris les sites peuvent avoir deux niveaux d'importance :
Obligatoire et Secondaire.

##### Obligatoire
Les sites Obligatoire sont les sites qui répondent aux critères suivants, tous les autres sont alors considérés comme secondaires.
- Mode simple
    - Si un site principal est séléctionné, il est considéré comme Obligatoire.
- Mode avancé
    - Freebet
        - Si un ou plusieurs sites on une priorité freebet de 1, ce sont les Obligatoires
        - Tous les sites ayant une mission Obligatoire sont également considérés comme Obligatoires (ils reçoivent au moins un pari, en cash, puisque seuls les sites en priorité 1 jouent en freebet ; en multi-sites, la couverture qui y perd le moins de cote y est placée)
    - Cash
        - Tous les sites ayant une mission Obligatoire sont considérés comme Obligatoires

#### Placement par site
##### Uni-site
Tous les paris du covering set sont placés sur le même site.
Pour calculer ce type de placement il faut suivre les règles suivantes : 
- 0 site obligatoire --> calculer pour tous les sites secondaires
- 1 site obligatoire --> calculer pour le site obligatoire
- 2 sites obligatoires --> ne pas calculer

En séquentiel, les couvertures sont alors toutes sur le site du combiné.

#### Multi-sites
Les paris du covering set sont placés sur au moins deux sites différents. Il doit toujours y avoir au moins un pari sur chaque site considérés comme obligatoires.
Avec plusieurs sites obligatoires, chacun est essayé sur chaque issue (et pas seulement le mieux coté) : une mission Unibet à cote 3 minimum peut ainsi prendre Arsenal à 3,02 même si Betclic y est à 3,06, Betclic faisant sa mission sur une autre issue.

**Complément au meilleur site** (Cash, simultané) : un pari principal n'est misé sur son site obligatoire qu'au minimum que demande sa mission (mise min., profit net min. ou profit brut) ; ce qu'il faudrait miser en plus sur cette issue va sur un site secondaire mieux coté. Ex. mission Betclic, mise min. 5 € : Nul Betclic 2,60 × 5 € + Nul PIWIx 2,80 × 0,84 € plutôt que Nul Betclic × 5,88 €. Le complément n'est proposé que s'il fait gagner au moins 1 centime, jamais en mise totale ni avec un boost. En uni-site, le résultat tout sur le site est gardé et sa variante avec complément s'y ajoute, en multi-sites (case Multi-sites cochée).
En séquentiel, les couvertures sont alors toutes sur d'autres sites que celui du combiné. Avec Uni-site et Multi-sites cochés, chaque combiné séquentiel est proposé dans les deux variantes, jamais avec un mélange des deux.

### Symetrie
La symétrie d'un convering set n'est prise en compte seulement s'il contient au moins un combiné sur au moins deux events. La symetrie va correspondre au fait d'avoir ou non les paris du deuxieme event, de la même façon pour chaque séléction du premier event

#### Covering set symetrique
Exemple de covering symétrique pour deux matchs en 1X2
M1 1 M2 1
M1 1 M2 X
M1 1 M2 2
M1 X M2 1
M1 X M2 X
M1 X M2 2
M1 2 M2 1
M1 2 M2 X
M1 2 M2 2

#### Covering set asymétrique
Si une couverture asymétrique ne remplis pas les conditions pour une mission (ex 3 combinés sur chaque paris), elle ne doit simplement pas être calculées.
Exemple de covering asymétrique pour deux matchs en 1X2
M1 1 M2 1
M1 1 M2 X
M1 1 M2 2
M1 X M2 1X
M1 X M2 2
M1 2

Mise en œuvre (simultané) : un match « ancre » et un de ses ensembles de couverture ; chaque issue de l'ancre est jouée seule, ou combinée avec un ensemble de couverture des autres matchs choisi pour elle. Il faut au moins deux issues combinées avec des ensembles différents (sinon c'est un asymétrique léger ou un symétrique). Pour contenir la combinatoire : pour chaque autre match, ses meilleurs ensembles de couverture (4 à 2 matchs, 2 au-delà) ; pour chaque issue de l'ancre, ses 3 meilleures combinaisons et le simple ; puis les 20 structures les plus prometteuses (score rapide sur les meilleures cotes) par combinaison de matchs sont calculées. Il faut donc, pour les autres matchs, plusieurs façons de les couvrir en Back combinable (ex. 1X2 et double chance) : une couverture par Lay ne se combine pas.

#### Covering set asymétrique léger
Un cas intermédiaire entre symétrique et asymétrique. Pour chaque combiné, un event est considéré comme "ancre" (MF) : un sous-ensemble de ses issues est placé côté combiné (en produit cartésien symétrique avec les autres events), les issues restantes de l'ancre sont couvertes en simples. Le calculateur itère sur chaque event possible comme ancre, chaque market de l'ancre et chaque sous-ensemble K ∈ [1, k-1] de ses issues.

Exemple (3 events, M1 2 issues, M2 3 issues, M3 2 issues, ancre = M1, K=1) :
M1 1 • M2 1 • M3 1X
M1 1 • M2 1 • M3 2
M1 1 • M2 X • M3 1X
M1 1 • M2 X • M3 2
M1 1 • M2 2 • M3 1X
M1 1 • M2 2 • M3 2
M1 X2

Exemple (3 events, M1 3 issues, M2 2 issues, M3 2 issues, ancre = M1, K=1) :
M1 1 • M2 BTTS Oui • M3 1X
M1 1 • M2 BTTS Oui • M3 2
M1 1 • M2 BTTS Non • M3 1X
M1 1 • M2 BTTS Non • M3 2
M1 X
M1 2

Seule la méthode Simultané produit des résultats asymétriques légers (incompatible avec le paradigme séquentiel qui repose sur un unique pari principal). Pour contenir la combinatoire, le calculateur ne retient que les top 20 variantes les plus prometteuses par combinaison d'events, classées par un score rapide basé sur les meilleures cotes disponibles par site.

### Exemples
Notation :
- `M1 A • M2 B` : un pari combiné (issue A du match 1 et issue B du match 2) ; `M1 A` seul : un pari simple ; `M2 AB` : une issue qui en regroupe deux (ex. double chance 1X).
- `Seq n - …` (séquentiel) : pari placé seulement si les sélections des n premiers matchs du combiné ont gagné ; sans préfixe, le pari est placé dès le départ.
- Pour les multi-sites, le site de chaque pari est précisé : SP (site principal), S1 (site optionnel 1), S2 (site optionnel 2). En uni-site, tous les paris sont sur SP.

Seul le symétrique existe en séquentiel (l'asym. léger et l'asymétrique sont propres au simultané) ; un seul match ne fait jamais de séquentiel (un simple est du simultané).

#### Séquentiel • Uni • Sym
##### 1 event
Séquentiel impossible pour 1 seul event

##### 2 events combinés
Exemple 1 - 2 events (M1 3 issues; M2 3 issues) : une issue jouée par match, couvertures réparties
M1 A • M2 A
M1 B
M1 C
Seq 1 - M2 B
Seq 1 - M2 C

Exemple 2 - 2 events (M1 3 issues; M2 3 issues) : deux issues jouées sur M2, deux combinés qui rapportent la même chose
M1 A • M2 A
M1 A • M2 B
M1 B
M1 C
Seq 1 - M2 C

Exemple 3 - 2 events (M1 3 issues; M2 3 issues) : deux issues jouées sur M1
M1 A • M2 A
M1 B • M2 A
M1 C
Seq 1 - M2 B
Seq 1 - M2 C

Exemple 4 - 2 events (M1 2 issues; M2 3 issues)
M1 A • M2 A
M1 A • M2 B
M1 B
Seq 1 - M2 C

Exemple 5 - 2 events (M1 2 issues; M2 3 issues)
M1 A • M2 A
M1 B
Seq 1 - M2 B
Seq 1 - M2 C

Exemple 6 - 2 events (M1 2 issues; M2 2 issues)
M1 A • M2 A
M1 B
Seq 1 - M2 B

##### 3 events combinés
Chaque match commence après le résultat du précédent ; la couverture du match 3 n'est placée que si les sélections des matchs 1 et 2 ont gagné.

Exemple 1 - 3 events (M1 3 issues; M2 3 issues; M3 3 issues)
M1 A • M2 A • M3 A
M1 B
M1 C
Seq 1 - M2 B
Seq 1 - M2 C
Seq 2 - M3 B
Seq 2 - M3 C

Exemple 2 - 3 events (M1 3 issues; M2 3 issues; M3 3 issues) : deux issues jouées sur M2
M1 A • M2 A • M3 A
M1 A • M2 B • M3 A
M1 B
M1 C
Seq 1 - M2 C
Seq 2 - M3 B
Seq 2 - M3 C

Exemple 3 - 3 events (M1 3 issues; M2 3 issues; M3 3 issues) : deux issues jouées sur M1 et sur M3, quatre combinés
M1 A • M2 A • M3 A
M1 A • M2 A • M3 B
M1 B • M2 A • M3 A
M1 B • M2 A • M3 B
M1 C
Seq 1 - M2 B
Seq 1 - M2 C
Seq 2 - M3 C

Exemple 4 - 3 events (M1 2 issues; M2 3 issues; M3 2 issues)
M1 A • M2 A • M3 A
M1 B
Seq 1 - M2 B
Seq 1 - M2 C
Seq 2 - M3 B

Exemple 5 - 3 events (M1 2 issues; M2 2 issues; M3 2 issues)
M1 A • M2 A • M3 A
M1 B
Seq 1 - M2 B
Seq 2 - M3 B

#### Séquentiel • Uni • Asym. léger
Non produit : l'asym. léger est propre au simultané (le séquentiel repose sur un combiné principal dont chaque sélection est couverte à part).

#### Séquentiel • Uni • Asym
Non produit : l'asymétrique est propre au simultané.

#### Séquentiel • Multi • Sym
##### 1 event
Séquentiel impossible pour 1 seul event

##### 2 events combinés
Mêmes structures que Séquentiel • Uni • Sym, le combiné sur le site principal et les couvertures sur d'autres sites (Lay possibles sur un exchange). Chaque issue couverte va sur son meilleur site.

Exemple 1 - 2 events (M1 3 issues; M2 3 issues)
M1 A • M2 A (SP)
M1 B (S1)
M1 C (S2)
Seq 1 - M2 B (S1)
Seq 1 - M2 C (S1)

Exemple 2 - 2 events (M1 2 issues; M2 3 issues) : deux issues jouées sur M2
M1 A • M2 A (SP)
M1 A • M2 B (SP)
M1 B (S1, Lay de M1 A)
Seq 1 - M2 C (S2)

##### 3 events combinés
Exemple 1 - 3 events (M1 3 issues; M2 2 issues; M3 3 issues)
M1 A • M2 A • M3 A (SP)
M1 B (S1)
M1 C (S2)
Seq 1 - M2 B (S1)
Seq 2 - M3 B (S2)
Seq 2 - M3 C (S1)

#### Séquentiel • Multi • Asym. léger
Non produit : l'asym. léger est propre au simultané.

#### Séquentiel • Multi • Asym
Non produit : l'asymétrique est propre au simultané.

#### Simultané • Uni • Sym
##### 1 event
Exemple 1 - 1 event (M1 3 issues)
M1 A
M1 B
M1 C

Exemple 2 - 1 event (M1 2 issues, ex. M1 AB = double chance 1X)
M1 AB
M1 C

##### 2 events combinés
Exemple 1 - 2 events (M1 3 issues; M2 3 issues) : produit de tous les ensembles de couverture
M1 A • M2 A
M1 A • M2 B
M1 A • M2 C
M1 B • M2 A
M1 B • M2 B
M1 B • M2 C
M1 C • M2 A
M1 C • M2 B
M1 C • M2 C

Exemple 2 - 2 events (M1 2 issues; M2 3 issues)
M1 A • M2 A
M1 A • M2 B
M1 A • M2 C
M1 B • M2 A
M1 B • M2 B
M1 B • M2 C

##### 3 events combinés
Exemple 1 - 3 events (M1 2 issues; M2 2 issues; M3 2 issues)
M1 A • M2 A • M3 A
M1 A • M2 A • M3 B
M1 A • M2 B • M3 A
M1 A • M2 B • M3 B
M1 B • M2 A • M3 A
M1 B • M2 A • M3 B
M1 B • M2 B • M3 A
M1 B • M2 B • M3 B

#### Simultané • Uni • Asym. léger
##### 1 event
Impossible pour 1 seul event (il faut un combiné).

##### 2 events combinés
Exemple 1 - 2 events (M1 3 issues; M2 3 issues), ancre M1, K = 1 : une issue de l'ancre combinée, les autres en simples
M1 A • M2 A
M1 A • M2 B
M1 A • M2 C
M1 B
M1 C

Exemple 2 - 2 events (M1 3 issues; M2 2 issues), ancre M1, K = 2
M1 A • M2 A
M1 A • M2 B
M1 B • M2 A
M1 B • M2 B
M1 C

##### 3 events combinés
Exemple 1 - 3 events (M1 2 issues; M2 3 issues; M3 2 issues), ancre M1, K = 1
M1 A • M2 A • M3 A
M1 A • M2 A • M3 B
M1 A • M2 B • M3 A
M1 A • M2 B • M3 B
M1 A • M2 C • M3 A
M1 A • M2 C • M3 B
M1 B

#### Simultané • Uni • Asym
##### 1 event
Impossible pour 1 seul event (il faut un combiné).

##### 2 events combinés
Chaque issue de l'ancre est jouée seule ou combinée avec son propre ensemble de couverture de l'autre match ; au moins deux issues combinées avec des ensembles différents.

Exemple 1 - 2 events (M1 3 issues; M2 3 issues, ex. 1X2 et double chance), ancre M1
M1 A • M2 A
M1 A • M2 B
M1 A • M2 C
M1 B • M2 AB
M1 B • M2 C
M1 C

Exemple 2 - 2 events (M1 3 issues; M2 3 issues), ancre M1, aucune issue seule
M1 A • M2 A
M1 A • M2 BC
M1 B • M2 AB
M1 B • M2 C
M1 C • M2 A
M1 C • M2 B
M1 C • M2 C

##### 3 events combinés
Exemple 1 - 3 events (M1 3 issues; M2 3 issues; M3 2 issues), ancre M1 : chaque issue combinée choisit un ensemble de couverture par autre match
M1 A • M2 A • M3 A
M1 A • M2 A • M3 B
M1 A • M2 BC • M3 A
M1 A • M2 BC • M3 B
M1 B • M2 AB • M3 A
M1 B • M2 AB • M3 B
M1 B • M2 C • M3 A
M1 B • M2 C • M3 B
M1 C

#### Simultané • Multi • Sym
Mêmes structures que Simultané • Uni • Sym, chaque pari sur son meilleur site : au moins deux sites, et au moins un pari sur chaque site obligatoire.

##### 1 event
Exemple 1 - 1 event (M1 3 issues)
M1 A (SP)
M1 B (S1)
M1 C (S2, ou Lay de M1 C sur un exchange)

##### 2 events combinés
Exemple 1 - 2 events (M1 2 issues; M2 2 issues)
M1 A • M2 A (SP)
M1 A • M2 B (SP)
M1 B • M2 A (S1)
M1 B • M2 B (S2)

##### 3 events combinés
Exemple 1 - 3 events (M1 2 issues; M2 2 issues; M3 2 issues)
M1 A • M2 A • M3 A (SP)
M1 A • M2 A • M3 B (S1)
M1 A • M2 B • M3 A (SP)
M1 A • M2 B • M3 B (SP)
M1 B • M2 A • M3 A (S1)
M1 B • M2 A • M3 B (S2)
M1 B • M2 B • M3 A (SP)
M1 B • M2 B • M3 B (S1)

#### Simultané • Multi • Asym. léger
##### 1 event
Impossible pour 1 seul event (il faut un combiné).

##### 2 events combinés
Exemple 1 - 2 events (M1 3 issues; M2 3 issues), ancre M1, K = 1 : les simples de l'ancre peuvent aller sur un exchange (Lay)
M1 A • M2 A (SP)
M1 A • M2 B (SP)
M1 A • M2 C (S1)
M1 B (S2, Lay)
M1 C (S1)

##### 3 events combinés
Exemple 1 - 3 events (M1 2 issues; M2 2 issues; M3 2 issues), ancre M1, K = 1
M1 A • M2 A • M3 A (SP)
M1 A • M2 A • M3 B (S1)
M1 A • M2 B • M3 A (SP)
M1 A • M2 B • M3 B (S1)
M1 B (S2)

#### Simultané • Multi • Asym
##### 1 event
Impossible pour 1 seul event (il faut un combiné).

##### 2 events combinés
Exemple 1 - 2 events (M1 3 issues; M2 3 issues), ancre M1
M1 A • M2 A (SP)
M1 A • M2 B (SP)
M1 A • M2 C (S1)
M1 B • M2 AB (SP)
M1 B • M2 C (S1)
M1 C (S2)

##### 3 events combinés
Exemple 1 - 3 events (M1 3 issues; M2 3 issues; M3 2 issues), ancre M1
M1 A • M2 A • M3 A (SP)
M1 A • M2 A • M3 B (S1)
M1 A • M2 BC • M3 A (SP)
M1 A • M2 BC • M3 B (SP)
M1 B • M2 AB • M3 A (S1)
M1 B • M2 AB • M3 B (SP)
M1 B • M2 C • M3 A (SP)
M1 B • M2 C • M3 B (S2)
M1 C (S2)

## Résultats
L'affichage des résultats doit se faire dans un tableau dont chaque ligne contient un covering set. Il est possible d'ouvrir le détail d'une ligne pour voir les différents paris qui sont placés pour ce covering set.
Pour chaque pari, le détail affiche son « Gain » : le montant crédité si ce pari gagne (mise × cote ; en freebet la mise n'est pas rendue, soit mise × (cote − 1) ; pour un Lay, la liability rendue plus la mise moins la commission).

Les nombres sont affichés à la française (v7.27.1) : virgule décimale et espace entre les milliers (« 3 345 565,07 € »). Les liens vers Calc-couverture et Couv-Seq gardent des nombres sans espace.

Pour chaque ligne il faut afficher les informations suivantes : 
- Méthodes
- Nb event(s)
- Date event(s)
- Event(s)
- Marché(s)
- Autres sites
- Nb paris
- Cash engagé
- Cotes
- Résultat
- Taux

### Méthodes
Contient les différentes méthodes utilisées pour ce covering set.

### Nb event(s)
Contient le nb d'events distincts qui sont utilisés dans ce covering set

### Date event(s)
Pour chaque ligne d'events, affiche la date de l'event en question

### Event(s)
Pour chaque event dans le covering set affiche une ligne avec le nom de l'event : « Équipe 1 vs Équipe 2 » pour un match, le nom du tournoi pour un tournoi (golf, v7.25.1 : « Open de Maurice », et non ses ~150 golfeurs mis bout à bout ; le golfeur parié est dans le détail du pari, « Vainqueur Casey Jarvis »). Dans la liste des résultats (v7.25.2), le tournoi est suivi du golfeur parié : « Open de Maurice — Casey Jarvis » ; la recherche trouve aussi le golfeur. Buteurs (v7.34.0, marchés Buteur, Premier Buteur, Dernier Buteur) : le match est suivi du joueur parié (« PSG vs OM — Ousmane Dembélé »), que la recherche trouve aussi.

Buteurs, risque du remplaçant (v7.34.0) : le détail d'un résultat qui contient un pari sur un joueur rappelle de ne parier que s'il est titulaire. PIWIx annule le pari d'un joueur qui ne commence pas le match ; un bookmaker comme Unibet le garde dès que le joueur entre en jeu : la mise peut être perdue sans que le Lay la couvre. Le rappel disparaît quand les compositions sont sorties (`compositions: true` sur le match, ajouté par Betxtractor-3000 ≥ 0.62.0) : PIWIx ne cote alors plus que les titulaires. Aucune cote n'est écartée.

### Marché(s)
Pour chaque ligne d'events, affiche les marchés qui sont utilisés

### Autres sites
Affiche les sites supplémentaires du covering set (v7.27.0) : ceux de ses paris, sauf le ou les sites principaux (sites des paris principaux, soit le site principal en mode simple et les sites obligatoires en mode avancé). Chaque site est une pastille à ses couleurs. « – » si tout est joué sur le site principal.
Filtre : la liste de tous les sites du JSON, tous cochés par défaut (avec « Tout cocher » / « Tout décocher »). Décocher un site retire les covering sets qui l'utilisent comme site supplémentaire. Tout décocher ne garde que les covering sets joués entièrement sur le ou les sites principaux.

### Nb paris
Affiche le nombre de paris au total utilisés pour ce covering set

### Cash engagé
Affiche le total de cash engagé (liability comprise) pour ce covering set

### Cotes
Affiche la plus petite et la plus grande cote des paris utilisés dans ce covering set

### Résultat
Affiche en € la perte totale du covering set

### Taux
Affiche le TRJ du covering set (en Freebet : le taux de conversion, profit / freebets utilisés, priorité 2 comprise). En Freebet, les résultats sont triés par taux ; la colonne Taux est triable.
En Cash, les résultats sont triés par profit, et non par taux : le montant d'une mission étant fixé (ex. « Mise min. par pari »), le meilleur résultat est celui qui la remplit au moindre coût. Un meilleur taux demande souvent bien plus de couvertures, donc une perte plus grande (fichier du 13/11 : 93,3 % pour −0,84 € contre 96,2 % pour −4,70 €, même mission de 10 € sur VBET).
Couleur : en Cash, vert à partir de 97 % (perte ≤ 3 %), orange à partir de 93 %, rouge en dessous ; en Freebet (taux de conversion), vert à partir de 75 %, orange à partir de 55 %.

### Pills Mission garantie / Mission ou remboursé
Quand "Mission garantie" et "Mission ou remboursé" sont toutes deux cochées (et disponibles), deux pills apparaissent au-dessus du tableau, sous la recherche. Chacune indique la plus faible perte de sa catégorie, calculée sur tous les résultats (sans les filtres de colonnes ni la recherche, pour un chiffre stable). Un clic l'active ou la désactive : activée, les covering sets de la catégorie sont dans la liste ; désactivée, ils n'y sont plus. Les deux sont actives après chaque calcul ; désactiver la dernière active réactive l'autre. Une catégorie sans résultat est grisée ("aucun résultat").

### Filtres par colonne
Chaque colonne du tableau de résultats propose un filtre. Le filtre "Méthode" propose notamment les combinaisons :
- Séq. · Uni · Sym.
- Séq. · Multi · Sym.
- Simult. · Uni · Sym.
- Simult. · Multi · Sym.
- Simult. · Uni · Asym. lég.
- Simult. · Multi · Asym. lég.
- Simult. · Uni · Asym.
- Simult. · Multi · Asym.

Le filtre "Autres sites" (v7.27.0) est décrit avec sa colonne.

## Architecture technique
### Moteur de calcul
Le moteur est exécuté dans un pool de Web Workers (un par cœur CPU, jusqu'à 8) pour paralléliser les calculs. Chaque worker reçoit un shard `{ index, count }` et ne traite que les combinaisons d'events où `counter % count === index`. Les résultats de chaque worker sont agrégés et triés par profit sur le thread principal.

Depuis v7.36.0, le calcul est plus rapide (environ 30 % de moins en football, rugby inchangé) pour exactement les mêmes résultats : les cotes des combinés déjà calculées sont réutilisées.

En simultané, seuls les 200 meilleurs résultats de chaque combinaison de matchs sont gardés, séparément pour « Mission garantie » et « Mission ou remboursé » (v7.30.0). Sans cette limite, deux matchs riches en marchés (rugby : totaux de points sur de nombreuses lignes) donnaient à eux seuls des centaines de milliers de variantes très perdantes, et le calcul saturait la mémoire.

Depuis v7.31.0 (Cash sans boost, et Freebet sans boost depuis v7.32.0 : taux de conversion maximal possible × freebet utilisé), le calcul saute les couvertures et les répartitions entre sites qui ne peuvent pas entrer dans ces 200 meilleurs : leur profit maximum possible (meilleures cotes, montant minimum des missions) est déjà en dessous. Mêmes résultats, 2 à 3,5 fois plus vite sur les gros calculs (deux matchs de TOP 14 : 14 s → 4 s en Gagner). En Miser, la mise minimale s'applique à chaque pari principal du site (v7.33.0) : une répartition qui met un outsider en principal sur un site à 5 € minimum est écartée d'avance ; combinés de 3 matchs de TOP 14 : ~4 fois plus rapides.
La barre de progression couvre tout le calcul (simultané puis séquentiel) : chaque worker annonce dès le départ le nombre de combinaisons de sa part, et l'interface additionne les workers.

### Missions et filtres
- Le filtre global "Cote min. par sélection" ne s'applique qu'aux combinés (≥ 2 legs), pas aux paris simples. Il porte sur les paris principaux (Cash) et sur les paris en freebet (Freebet) ; les couvertures sont libres.
- Chaque mission peut définir ses propres `coteMin` et `coteMinParSelection` ; `coteMinParSelection` est vérifiée sur chaque leg individuel des paris combinés côté site de la mission.