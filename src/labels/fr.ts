// The French texts of the editor and of its toolbar (`k-meleon/labels/fr`): a label table the host gives to `labels`
// (`editor.labels = fr`). It covers the standard vocabulary, the editor's own messages and the built-in text types; a key that
// is not here keeps its English text. An entry point of its own, so that an English application does not load it.
//
// A data module: it imports types only. French typography: a no-break space (U+00A0) before `:`, `;`, `?` and `!`.
// Guide: docs/guides/localization.md

import type { EditorLabels } from '../core';

/** The French label table. */
export const fr = {
  // The editor.
  valueMissing: 'Veuillez renseigner ce champ.',
  // The toolbar and the commands of every editor.
  toolbar: 'Mise en forme du texte',
  undo: 'Annuler',
  redo: 'Rétablir',
  selectAll: 'Tout sélectionner',
  toggleSource: 'Source',
  leaveEditorHint: 'Appuyez sur Échap, puis sur Tabulation pour quitter l’éditeur.',
  // The standard vocabulary.
  paragraph: 'Paragraphe',
  heading: 'Titre',
  heading1: 'Titre 1',
  heading2: 'Titre 2',
  heading3: 'Titre 3',
  heading4: 'Titre 4',
  heading5: 'Titre 5',
  heading6: 'Titre 6',
  blockquote: 'Citation',
  bulletList: 'Liste à puces',
  orderedList: 'Liste numérotée',
  listItem: 'Élément de liste',
  taskList: 'Liste de tâches',
  toggleTask: 'Cocher ou décocher la tâche',
  taskCompleted: 'Terminée',
  checked: 'Case à cocher',
  codeBlock: 'Bloc de code',
  horizontalRule: 'Séparateur horizontal',
  bold: 'Gras',
  italic: 'Italique',
  underline: 'Souligné',
  strike: 'Barré',
  code: 'Code en ligne',
  link: 'Lien',
  hardBreak: 'Saut de ligne',
  softBreak: 'Retour à la ligne simple',
  image: 'Image',
  entity: 'Mention',
  // The dialog of a command (links).
  url: 'URL',
  title: 'Titre',
  apply: 'Appliquer',
  cancel: 'Annuler',
  removeLink: 'Supprimer le lien',
  required: 'Ce champ est obligatoire.',
  urlInvalid: 'Cette URL n’est pas autorisée\u00a0: utilisez http, https, mailto, tel ou une adresse relative.',
  // The confirmation of a conversion: `{type}` is the name of the target type.
  convertTo: 'Convertir au format {type}',
  convertLoss: 'La conversion au format {type} fait perdre du contenu\u00a0:',
  convert: 'Convertir',
  text: 'Texte',
  level: 'Niveau',
  language: 'Langage',
  start: 'Numéro de départ',
  alt: 'Texte alternatif',
  href: 'Adresse du lien',
  src: 'Adresse de l’image',
  // The groups of the toolbars of the built-in types.
  formatting: 'Mise en forme',
  blockType: 'Type de bloc',
  blocks: 'Blocs',
  links: 'Liens',
  // The screenplay type.
  element: 'Élément',
  sceneHeading: 'Intitulé de scène',
  action: 'Action',
  character: 'Personnage',
  parenthetical: 'Didascalie',
  dialogue: 'Dialogue',
  transition: 'Transition',
  lyrics: 'Paroles',
  centered: 'Centré',
  section: 'Section',
  section1: 'Section',
  section2: 'Sous-section',
  section3: 'Sous-sous-section',
  synopsis: 'Synopsis',
  note: 'Note',
  boneyard: 'Texte écarté',
  pageBreak: 'Saut de page',
  titleField: 'Champ de la page de titre',
  titlePage: 'Page de titre',
  titleTitle: 'Titre',
  titleCredit: 'Mention',
  titleAuthor: 'Auteur',
  titleSource: 'Source',
  titleDraftDate: 'Date de la version',
  titleContact: 'Contact',
  titleCopyright: 'Droits d’auteur',
  dualDialogue: 'Dialogue simultané',
  sceneNumber: 'Numéro de scène…',
  sceneNumberField: 'Numéro de scène',
  inlineNote: 'Note dans la ligne',
  inlineBoneyard: 'Écarter la sélection',
  // Printing; `more` and `continued` are on the printed pages.
  print: 'Imprimer…',
  printLetter: 'Lettre US',
  printA4: 'A4',
  more: '(À SUIVRE)',
  continued: '(SUITE)',
} satisfies EditorLabels;

export default fr;
