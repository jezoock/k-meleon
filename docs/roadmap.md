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

Les versions : 0.1.0 pour V1, 0.2.0 pour V2, 0.3.0 pour V3, 0.4.0 pour V4 ; 1.0.0 quand l'API est figée.

## Déroulé d'une tâche

1. Validation du lancement.
2. Une consigne précise (contexte, critères d'acceptation, commandes de vérification) à un sous-agent d'implémentation, du modèle et de l'effort indiqués, sur la branche de la tâche.
3. La pull request, puis la revue par un autre sous-agent ; les corrections retournent au sous-agent d'implémentation.
4. CI verte et revue faite : fusion, et compte rendu.

## Phase 0 — Socle

| ID    | Livrable                                                                                                                                                                                                                                      | Dépôt     | Modèle · effort | Revue                   | Statut |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------- | ----------------------- | ------ |
| KM-00 | Commit initial : README, licence MIT, `.gitignore`, cette feuille de route                                                                                                                                                                    | k-meleon  | orchestrateur   | —                       | fait   |
| KM-01 | Squelette Stencil calqué sur dot-stash (Node 22, Stencil 4.45, TS 5.8, Vitest unitaire et navigateur, ESLint, Prettier, Stylelint), dépendance dot-stash 0.3.0, sorties `dist`, `dist-custom-elements`, `www`, CI GitHub Actions, page de dev | k-meleon  | Sonnet · medium | Sonnet · low            |        |
| KM-02 | Architecture et contrats (ADR et interfaces TypeScript, sans implémentation) : modèle de document, contrat d'un type de texte, schéma de syntaxe, commandes, événements                                                                       | k-meleon  | Opus · high     | vous et l'orchestrateur |        |
| KM-03 | Noyau de `<km-editor type="plain">` : ProseMirror, sélection, historique, commandes de base                                                                                                                                                   | k-meleon  | Opus · high     | Opus · high             |        |
| KM-04 | Intégration hôte : `value`, `name`, association aux formulaires (`ElementInternals`), événements, `readonly`, `disabled`, `placeholder`, `required`, accessibilité                                                                            | k-meleon  | Sonnet · high   | Sonnet · medium         |        |
| KM-05 | Registre des types : `registerTextType()`, attribut `type`, un point d'entrée par type, changement de type                                                                                                                                    | k-meleon  | Sonnet · high   | Sonnet · medium         |        |
| KM-06 | Icônes d'édition (Lucide) dans le moteur SCSS, version 0.4.0                                                                                                                                                                                  | dot-stash | Haiku · medium  | Haiku · low             |        |
| KM-07 | `km-toolbar` avec les composants dot-stash, générée depuis les commandes du type : raccourcis, rôle `toolbar`, mode mobile                                                                                                                    | k-meleon  | Sonnet · medium | Sonnet · medium         |        |
| KM-08 | Thème SCSS des `km-*` sur le moteur de dot-stash, clair et sombre                                                                                                                                                                             | k-meleon  | Sonnet · low    | Haiku · low             |        |
| KM-09 | Kit d'intégration : documentation et exemples HTML pur, Vite, React, Vue, Angular ; test en émulation mobile                                                                                                                                  | k-meleon  | Sonnet · medium | Haiku · low             |        |

## V1 — Markdown, HTML, RTF

| ID    | Livrable                                                                                                                                      | Modèle · effort | Revue                  | Statut |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------------------- | ------ |
| KM-10 | Moteur de syntaxe déclaratif : délimiteurs, balises, préfixes de ligne, attributs, échappements, imbrication ; lecture et écriture génériques | Opus · xhigh    | Opus · high            |        |
| KM-11 | Type Markdown : sous-ensemble de CommonMark et barré ; conversion à la frappe (`## ` → titre) ; collage                                       | Sonnet · high   | Sonnet · medium        |        |
| KM-12 | Type HTML basique : liste blanche de balises, assainissement (scripts, attributs `on*`, liens `javascript:`)                                  | Sonnet · high   | Opus · high (sécurité) |        |
| KM-13 | Type RTF (import et export) : gras, italique, souligné, barré, paragraphes, titres, listes simples, Unicode                                   | Sonnet · high   | Sonnet · medium        |        |
| KM-14 | Vue source, conversion entre types (avec avertissement de perte), presse-papiers texte, HTML et RTF                                           | Sonnet · medium | Sonnet · medium        |        |
| KM-15 | `defineTextType()` public : validation avec messages clairs, guide, deux exemples (BBCode `[b]…[/b]`, wiki)                                   | Sonnet · medium | Sonnet · low           |        |
| KM-16 | Release V1 : workflow de release (archive attachée, comme dot-stash), changelog, version 0.1.0                                                | Haiku · medium  | Haiku · low            |        |

## V2 — Script et code

| ID    | Livrable                                                                                                                                                                   | Modèle · effort | Revue           | Statut |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------- | ------ |
| KM-20 | Type Script : en-tête de scène, action, personnage, parenthèse, dialogue, transition ; enchaînement Entrée/Tab ; majuscules automatiques ; Courier Prime ; marges standard | Sonnet · high   | Sonnet · medium |        |
| KM-21 | Script : import et export Fountain, mise en page d'impression (A4, US Letter), numéros de scène                                                                            | Sonnet · medium | Sonnet · low    |        |
| KM-22 | Type Code basique : chasse fixe, Tab et Maj+Tab, indentation automatique, numéros de ligne, coloration simple (JS, JSON, HTML, CSS)                                        | Sonnet · medium | Sonnet · low    |        |
| KM-23 | Release V2 (0.2.0)                                                                                                                                                         | Haiku · low     | —               |        |

## V3 — Block builder

| ID    | Livrable                                                                                                                                                    | Dépôt     | Modèle · effort | Revue           | Statut |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------- | --------------- | ------ |
| KM-30 | Glisser-déposer (pointeur et tactile) dans `ds-sortable`, en plus du clavier et des boutons ; release                                                       | dot-stash | Sonnet · high   | Sonnet · medium |        |
| KM-31 | Modèle de blocs : arbre de blocs typés, un bloc texte contient un `km-editor` de n'importe quel type ; JSON et HTML à délimiteurs (`<!-- km:paragraph -->`) | k-meleon  | Opus · high     | Opus · high     |        |
| KM-32 | `<km-block-builder>` : insertion « + » et « / », réordonnancement, barre d'outils de bloc, panneau de réglages, historique global                           | k-meleon  | Sonnet · high   | Sonnet · medium |        |
| KM-33 | Blocs de base : paragraphe, titre, liste, citation, image (téléversement fourni par l'hôte), code, séparateur, colonnes                                     | k-meleon  | Sonnet · medium | Sonnet · low    |        |
| KM-34 | `registerBlockType()` public, guide et exemple                                                                                                              | k-meleon  | Sonnet · low    | Haiku · low     |        |
| KM-35 | Release V3 (0.3.0)                                                                                                                                          | k-meleon  | Haiku · low     | —               |        |

## V4 — Autocomplétion sur données liées

| ID    | Livrable                                                                                                                                                                                               | Modèle · effort | Revue           | Statut |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | --------------- | ------ |
| KM-40 | Moteur d'autocomplétion : sources synchrones ou asynchrones (annulation, délai, cache), déclencheurs (`@`, `#`, `[[`, expression), insertion en texte ou en entité liée (`[@Léa](user:42)`, `data-id`) | Opus · high     | Opus · high     |        |
| KM-41 | Liste de suggestions au curseur : motif combobox ARIA, clavier, tactile, placement sur mobile                                                                                                          | Sonnet · medium | Sonnet · medium |        |
| KM-42 | Sources fournies (liste statique, JSON distant, données du document : personnages d'un scénario…), intégration au block builder                                                                        | Sonnet · medium | Sonnet · low    |        |
| KM-43 | Release V4 (0.4.0)                                                                                                                                                                                     | Haiku · low     | —               |        |
