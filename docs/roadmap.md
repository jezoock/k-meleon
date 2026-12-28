# Feuille de route

Le plan de k-meleon, découpé en tâches : une tâche, une branche, une pull request. Les tâches faites sont marquées « fait » avec le lien de leur pull request.

## Principes

1. **Intégration facile** : `<km-editor>` est un web component (Stencil) associé aux formulaires, avec ses événements, utilisable en HTML pur, avec un bundler (Vite…) ou un framework (React, Vue, Angular), sur mobile comme sur desktop.
2. **Texte simple d'abord** : le cœur ne connaît que le texte simple (type `plain`) ; tout autre type de texte est un plugin.
3. **Un modèle, plusieurs syntaxes** : un modèle interne unique (blocs et marques) ; un _type de texte_ dit ce qu'il autorise, comment il s'écrit (sa syntaxe), et apporte ses commandes et sa barre d'outils.
4. **Syntaxe déclarative** : un type décrit sa syntaxe par des règles (délimiteurs `**…**`, balises ouvrantes et fermantes `<b>…</b>` ou `{\b …}`, préfixes de ligne `# `), qu'un moteur générique lit et écrit. Markdown, HTML et RTF sont construits dessus, comme les types des intégrateurs.

## Décisions

| #   | Sujet               | Décision                                                                                                                             |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Moteur d'édition    | ProseMirror (MIT), encapsulé derrière les interfaces de k-meleon : saisie mobile (IME), collage, historique                          |
| D2  | Mode d'édition      | Rendu (WYSIWYG), avec une bascule vers la source                                                                                     |
| D3  | Valeur              | `value` est une chaîne dans la syntaxe du type actif ; le modèle JSON est accessible par une méthode                                 |
| D4  | Préfixe des balises | `km-` (`<km-editor>`, `<km-toolbar>`, `<km-block-builder>`)                                                                          |
| D5  | Structure           | Un seul paquet Stencil, un point d'entrée par type (`k-meleon/types/markdown`) ; plusieurs paquets à reconsidérer en V3              |
| D6  | Frameworks          | Des exemples d'utilisation des custom elements (React 19, Vue, Angular les gèrent), pas de wrappers générés                          |
| D7  | Langue              | Code et README en anglais ; feuille de route en français                                                                             |
| D8  | Git                 | Une branche `claude/km-XX-<sujet>` par tâche, une pull request, fusion en un commit (squash) quand la CI est verte et la revue faite |

Les versions : 0.1.0 pour V1 (texte simple et Markdown), 0.2.0 pour V2 (script), 0.3.0 pour les types HTML et RTF, 0.4.0 pour V3, 0.5.0 pour V4 ; 1.0.0 quand l'API est figée.

## Déroulé d'une tâche

1. Validation du lancement.
2. Une consigne précise (contexte, critères d'acceptation, commandes de vérification) à un sous-agent d'implémentation, sur la branche de la tâche.
3. La pull request, puis la revue par un autre sous-agent ; les corrections retournent au sous-agent d'implémentation.
4. CI verte et revue faite : fusion, et compte rendu.

## Phase 0 — Socle

| ID    | Livrable                                                                                                                                                                                                                                      | Dépôt     | Statut                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------- |
| KM-00 | Commit initial : README, licence MIT, `.gitignore`, cette feuille de route                                                                                                                                                                    | k-meleon  | fait                                                                                                      |
| KM-01 | Squelette Stencil calqué sur dot-stash (Node 22, Stencil 4.45, TS 5.8, Vitest unitaire et navigateur, ESLint, Prettier, Stylelint), dépendance dot-stash 0.3.0, sorties `dist`, `dist-custom-elements`, `www`, CI GitHub Actions, page de dev | k-meleon  | fait ([#1](https://github.com/jezoock/k-meleon/pull/1))                                                   |
| KM-02 | Architecture et contrats (ADR et interfaces TypeScript, sans implémentation) : modèle de document, contrat d'un type de texte, schéma de syntaxe, commandes, événements                                                                       | k-meleon  | fait ([#2](https://github.com/jezoock/k-meleon/pull/2))                                                   |
| KM-03 | Noyau de `<km-editor type="plain">` : ProseMirror, sélection, historique, commandes de base                                                                                                                                                   | k-meleon  | fait ([#3](https://github.com/jezoock/k-meleon/pull/3), [#4](https://github.com/jezoock/k-meleon/pull/4)) |
| KM-04 | Intégration hôte : `value`, `name`, association aux formulaires (`ElementInternals`), événements, `readonly`, `disabled`, `placeholder`, `required`, accessibilité                                                                            | k-meleon  | fait ([#5](https://github.com/jezoock/k-meleon/pull/5))                                                   |
| KM-05 | Registre des types : `registerTextType()`, attribut `type`, un point d'entrée par type, changement de type                                                                                                                                    | k-meleon  | fait ([#6](https://github.com/jezoock/k-meleon/pull/6))                                                   |
| KM-06 | Icônes d'édition (Lucide) dans le moteur SCSS, version 0.4.0                                                                                                                                                                                  | dot-stash | fait ([dot-stash#10](https://github.com/jezoock/dot-stash/pull/10))                                       |
| KM-07 | `km-toolbar` avec les composants dot-stash, générée depuis les commandes du type : raccourcis, rôle `toolbar`, mode mobile                                                                                                                    | k-meleon  | fait ([#7](https://github.com/jezoock/k-meleon/pull/7))                                                   |
| KM-08 | Thème SCSS des `km-*` sur le moteur de dot-stash, clair et sombre                                                                                                                                                                             | k-meleon  | fait ([#8](https://github.com/jezoock/k-meleon/pull/8))                                                   |
| KM-09 | Kit d'intégration : documentation et exemples HTML pur, Vite, React, Vue, Angular ; test en émulation mobile                                                                                                                                  | k-meleon  | fait ([#9](https://github.com/jezoock/k-meleon/pull/9))                                                   |

## V1 — Texte simple et Markdown

Dans l'ordre de réalisation.

| ID    | Livrable                                                                                                                                                                                                                                                           | Statut                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| KM-10 | Moteur de syntaxe déclaratif : délimiteurs, balises, préfixes de ligne, attributs, échappements, imbrication ; lecture et écriture génériques ; opérations d'édition (marques, blocs, listes, citations, attributs) et commandes en fonctions                      | fait ([#10](https://github.com/jezoock/k-meleon/pull/10))                                                     |
| KM-11 | Type Markdown : sous-ensemble de CommonMark et barré ; conversion à la frappe (`## ` → titre) ; collage ; sécurité des URL et du rendu, commune à tous les types                                                                                                   | fait ([#11](https://github.com/jezoock/k-meleon/pull/11), [#12](https://github.com/jezoock/k-meleon/pull/12)) |
| KM-17 | Consolidation : fenêtre de saisie des liens, barre d'outils par défaut du texte simple, export de `KmEditorCustomEvent`, couleur des liens en mode sombre, barre d'outils au-dessus du clavier virtuel, barre d'outils à jour après un `setValue()` sans événement | fait ([#13](https://github.com/jezoock/k-meleon/pull/13))                                                     |
| KM-18 | Site de présentation sur GitHub Pages : page d'accueil, bac à sable, exemples d'intégration publiés, workflow de déploiement                                                                                                                                       | fait ([#14](https://github.com/jezoock/k-meleon/pull/14))                                                     |
| KM-14 | Vue source, conversion entre types (avec avertissement de perte), presse-papiers texte et HTML                                                                                                                                                                     | fait ([#15](https://github.com/jezoock/k-meleon/pull/15))                                                     |
| KM-15 | `defineTextType()` public : validation avec messages clairs, guide, deux exemples (BBCode `[b]…[/b]`, wiki)                                                                                                                                                        | fait ([#16](https://github.com/jezoock/k-meleon/pull/16), [#17](https://github.com/jezoock/k-meleon/pull/17)) |
| KM-16 | Release V1 : workflow de release (archive attachée, comme dot-stash), changelog, version 0.1.0                                                                                                                                                                     | fait ([#18](https://github.com/jezoock/k-meleon/pull/18))                                                     |

## V2 — Script

| ID    | Livrable                                                                                                                                                                                                                                                      | Statut                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| KM-20 | Type Script, dont la valeur est en Fountain : en-tête de scène, action, personnage, parenthèse, dialogue, transition ; éléments forcés (`!`, `@`, `.`, `>`) et emphases ; enchaînement Entrée/Tab ; majuscules automatiques ; Courier Prime ; marges standard | fait ([#19](https://github.com/jezoock/k-meleon/pull/19)) |
| KM-21 | Script : Fountain complet (page de titre, notes, double dialogue, sections et résumés, passages ignorés), mise en page d'impression (A4, US Letter), numéros de scène, (SUITE)                                                                                | fait ([#21](https://github.com/jezoock/k-meleon/pull/21)) |
| KM-24 | Consolidation V2 : libellés français (`k-meleon/labels/fr`), curseur exact entre vue riche et vue source, `kmModeChange` sur un `mode` refusé, `defineTextType()` figé, échappement dans l'exemple BBCode, lien sans sélection et raccourci de `unlink`       | fait ([#20](https://github.com/jezoock/k-meleon/pull/20)) |
| KM-23 | Release V2 (0.2.0)                                                                                                                                                                                                                                            | fait ([#22](https://github.com/jezoock/k-meleon/pull/22)) |
| KM-25 | Script : finitions : copie à l'intérieur d'un bloc sans marqueur, collage dans un dialogue vide, majuscules automatiques à la saisie seulement, caractères larges sur deux colonnes, pas de transition en haut de page, ligne vide avant des paroles          | fait ([#23](https://github.com/jezoock/k-meleon/pull/23)) |
| KM-26 | Markdown : fidélité : retours à la ligne simples conservés, listes aérées, liens e-mail `<nom@exemple.fr>`, cases à cocher (`- [ ]`)                                                                                                                          | fait ([#24](https://github.com/jezoock/k-meleon/pull/24)) |
| KM-29 | Performances : valeur réécrite seulement pour les blocs modifiés à chaque frappe, moteur de syntaxe plus rapide en lecture et en écriture, banc d'essai `npm run bench`, sorties de référence, tests de croissance fiables                                    | fait ([#25](https://github.com/jezoock/k-meleon/pull/25)) |
| KM-27 | Tests navigateur sous Firefox et WebKit en CI, impression et émulation iPhone comprises                                                                                                                                                                       | fait ([#26](https://github.com/jezoock/k-meleon/pull/26)) |
| KM-28 | Release 0.2.1                                                                                                                                                                                                                                                 | fait ([#27](https://github.com/jezoock/k-meleon/pull/27)) |

## Reprises

Tâches reprises de la section « En attente ».

| ID    | Livrable                                                                                                                         | Statut                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| KM-12 | Type HTML basique : liste blanche de balises, assainissement (scripts, attributs `on*`, liens `javascript:`)                     | fait ([#28](https://github.com/jezoock/k-meleon/pull/28)) |
| KM-13 | Type RTF (import et export) : gras, italique, souligné, barré, paragraphes, titres, listes simples, Unicode ; presse-papiers RTF | fait ([#29](https://github.com/jezoock/k-meleon/pull/29)) |
| KM-36 | Release 0.3.0 (types HTML et RTF) ; installation des navigateurs bornée dans la CI                                               | fait ([#30](https://github.com/jezoock/k-meleon/pull/30)) |

## Suites de la 0.3.0

| ID    | Livrable                                                                                                        | Statut                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| KM-37 | Markdown garde la fin de la ligne d'ouverture des blocs de code (` ```js title="a" `), hors de la page          | fait ([#31](https://github.com/jezoock/k-meleon/pull/31)) |
| KM-38 | Liens longs (jusqu'à 8 192 caractères) gardés dans les syntaxes à gabarits, Markdown compris, en temps linéaire | fait ([#33](https://github.com/jezoock/k-meleon/pull/33)) |
| KM-39 | CI : l'installation des navigateurs attend un miroir lent au lieu de le couper (correctif de KM-36)             | fait ([#32](https://github.com/jezoock/k-meleon/pull/32)) |

## En attente

Mises en attente le 21 décembre 2026, pour se concentrer sur le script et l'existant ; elles seront replanifiées plus tard.

| ID    | Livrable                                                                                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------- |
| KM-22 | Type Code basique : chasse fixe, Tab et Maj+Tab, indentation automatique, numéros de ligne, coloration simple (JS, JSON, HTML, CSS) |

## V3 — Block builder

| ID     | Livrable                                                                                                                                                                                                                                           | Dépôt     | Statut                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| KM-30  | Glisser-déposer (pointeur et tactile) dans `ds-sortable`, en plus du clavier et des boutons ; release 0.6.0                                                                                                                                        | dot-stash | fait ([dot-stash#13](https://github.com/jezoock/dot-stash/pull/13))                                           |
| KM-31  | Modèle de blocs : arbre de blocs typés, un bloc texte garde sa valeur dans la syntaxe de son type ; JSON et valeur à délimiteurs (`<!-- km:paragraph -->`) ; point d'entrée `k-meleon/blocks`                                                      | k-meleon  | fait ([#34](https://github.com/jezoock/k-meleon/pull/34), [#35](https://github.com/jezoock/k-meleon/pull/35)) |
| KM-32  | `<km-block-builder>` : rendu de l'arbre (un `km-editor` par bloc texte), insertion « + », navigation au clavier entre blocs, réordonnancement (`ds-sortable`, dot-stash 0.6.0), barre d'outils de bloc (« Déplacer vers… »), valeur et formulaires | k-meleon  | fait ([#36](https://github.com/jezoock/k-meleon/pull/36))                                                     |
| KM-32b | Menu « / », panneau de réglages du bloc, historique global (annuler, rétablir), mise en page mobile                                                                                                                                                | k-meleon  | fait ([#37](https://github.com/jezoock/k-meleon/pull/37))                                                     |
| KM-33  | Blocs de base : paragraphe, titre, liste, citation, image (téléversement fourni par l'hôte), code, séparateur, colonnes ; rendu HTML statique                                                                                                      | k-meleon  | fait ([#38](https://github.com/jezoock/k-meleon/pull/38))                                                     |
| KM-34  | `registerBlockType()` public, guide et exemple                                                                                                                                                                                                     | k-meleon  | fait ([#40](https://github.com/jezoock/k-meleon/pull/40))                                                     |
| KM-35  | Release V3 (0.4.0)                                                                                                                                                                                                                                 | k-meleon  | fait ([#41](https://github.com/jezoock/k-meleon/pull/41))                                                     |

## V4 — Autocomplétion sur données liées

Décisions du 25 décembre 2026 : une entité s'écrit `[@Léa](km:user/42)` en Markdown (préfixe `km:` réservé, reconnu sans configuration) ; les plugins sont publics (propriété `plugins`, expérimentale) ; la liste de suggestions est un composant de dot-stash.

| ID    | Livrable                                                                                                                                                                                                                                                                                                                | Dépôt     | Statut                                                                             |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------- |
| KM-40 | Plugins publics et entités : exécution des plugins (`setup()`, `PluginContext`, règles de saisie), propriété `plugins` de `<km-editor>`, entités écrites par Markdown (`[@Léa](km:user/42)`) et HTML (`data-km-entity`), libellé seul ailleurs avec perte signalée, rendu HTML statique, copier-coller, `getEntities()` | k-meleon  | fait ([#43](https://github.com/jezoock/k-meleon/pull/43))                          |
| KM-44 | Suites de la 0.4.0 : Entrée au milieu d'un bloc le coupe en deux, Maj+Entrée dans un titre, Retour arrière dans un conteneur personnalisé, libellés des valeurs d'attributs, test WebKit du menu de `<km-toolbar>`                                                                                                      | k-meleon  | fait ([#42](https://github.com/jezoock/k-meleon/pull/42))                          |
| KM-41 | Liste de suggestions au curseur (`ds-suggestions`) : motif combobox ARIA avec le focus dans le texte, clavier, pointeur et tactile, états chargement, vide et erreur, placement au-dessus du clavier virtuel ; release 0.7.0                                                                                            | dot-stash | fait ([dot-stash#14](https://github.com/jezoock/dot-stash/pull/14), release 0.7.0) |
| KM-42 | `createAutocomplete()` (`k-meleon/autocomplete`) : déclencheurs (`@`, `#`, `[[`, expression, type de bloc), sources synchrones ou asynchrones (délai, annulation, cache), insertion en entité ou en texte dans l'historique ; le menu « / » passe sur la liste de dot-stash                                             | k-meleon  | fait ([#44](https://github.com/jezoock/k-meleon/pull/44))                          |
| KM-43 | Sources fournies (liste statique, JSON distant, personnages d'un scénario), propriété `plugins` de `<km-block-builder>`, guide et démo                                                                                                                                                                                  | k-meleon  | fait ([#45](https://github.com/jezoock/k-meleon/pull/45))                          |
| KM-45 | Release V4 (0.5.0)                                                                                                                                                                                                                                                                                                      | k-meleon  | fait ([#46](https://github.com/jezoock/k-meleon/pull/46))                          |
