// The texts of the toolbar: label keys (`bold`, `heading2`, `blockType`) resolved the way the editor resolves its `labels`: the
// host application's translations first, then the English texts of the text type, then those of the standard vocabulary.

import type { LabelKey } from '../../core';

/** A table of texts by label key. */
export type LabelTable = Readonly<Record<LabelKey, string | undefined>>;

/**
 * The English texts of the standard vocabulary (the blocks, marks and atoms of `src/core/vocabulary.ts`), of the commands
 * every editor has, and of the toolbar itself. A text type brings the texts of its own keys (`labels`); these are the ones
 * it does not have to repeat, and what the toolbar falls back on.
 */
export const STANDARD_LABELS: LabelTable = {
  toolbar: 'Text formatting',
  undo: 'Undo',
  redo: 'Redo',
  selectAll: 'Select all',
  toggleSource: 'Source',
  paragraph: 'Paragraph',
  heading: 'Heading',
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  heading3: 'Heading 3',
  heading4: 'Heading 4',
  heading5: 'Heading 5',
  heading6: 'Heading 6',
  blockquote: 'Quote',
  bulletList: 'Bulleted list',
  orderedList: 'Numbered list',
  listItem: 'List item',
  codeBlock: 'Code block',
  horizontalRule: 'Horizontal rule',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  code: 'Inline code',
  link: 'Link',
  hardBreak: 'Line break',
  softBreak: 'Soft line break',
  image: 'Image',
  entity: 'Mention',
  // How the keyboard leaves an editor that uses Tab (a description of the editable element).
  leaveEditorHint: 'Press Escape, then Tab to leave the editor.',
  // The accessible name of the checkbox of a task list item.
  taskCompleted: 'Completed',
  // What a conversion to a type without task lists loses (the `checked` attribute of a list item).
  checked: 'Checkbox',
  // The prompt of a command (the link dialog), and its messages.
  url: 'URL',
  title: 'Title',
  apply: 'Apply',
  cancel: 'Cancel',
  removeLink: 'Remove link',
  // The confirmation of a conversion: `{type}` is the name of the target type. And the names of what a loss is, or became.
  convertTo: 'Convert to {type}',
  convertLoss: 'Converting to {type} loses content:',
  convert: 'Convert',
  text: 'Text',
  level: 'Level',
  language: 'Language',
  info: 'Code block details',
  start: 'Start number',
  alt: 'Alternative text',
  href: 'Link address',
  src: 'Image address',
  required: 'This field is required.',
  urlInvalid: 'This URL is not allowed: use http, https, mailto, tel, or a relative address.',
};

/** `heading-1` → `heading1`, `toggle-source` → `toggleSource`: the label key a command id suggests. */
export const camelCase = (id: string): string => id.replace(/-([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());

/** `heading-1` → `Heading 1`, `blockType` → `Block type`: the text of a command or a group nobody gave a label to. */
export const humanize = (id: string): string => {
  const words = id
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_\s]+/g, ' ')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : id;
};

/**
 * The text of the first key that has one, looking in each table in turn (the highest priority first), and for a key in
 * each table before the next key. `fallback` when no key has a text.
 */
export const resolveText = (keys: readonly (LabelKey | undefined)[], tables: readonly (LabelTable | undefined)[], fallback: string): string => {
  for (const key of keys) {
    if (key === undefined) continue;
    for (const table of tables) {
      const text = table?.[key];
      if (typeof text === 'string' && text) return text;
    }
  }
  return fallback;
};
