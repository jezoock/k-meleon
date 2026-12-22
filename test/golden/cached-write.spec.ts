// The value of an editor is written again after each edit from the blocks it kept (writeValueCached(), KM-29): it must be
// the string writing the whole document gives. Seeded random edits of every text type of the syntax engine (typing, line
// ends, commands, undo), each followed by that comparison.

import { describe, expect, it } from 'vitest';
import { bbcode } from '../../examples/text-types/bbcode';
import { wiki } from '../../examples/text-types/wiki';
import type { TextType } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { EditorEngine } from '../../src/engine/editor';
import { markdown } from '../../src/types/markdown';
import { plain } from '../../src/types/plain';
import { html, rtf } from '../fixtures/text-types';
import { bbcodeThread, markdownDocument, wikiArticle } from '../helpers/corpora';

/** A small deterministic generator (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const TEXTS = [
  'a',
  ' ',
  'word ',
  '*',
  '**',
  '_',
  '`',
  '[',
  ']',
  '(x)',
  '#',
  '# ',
  '- ',
  '1. ',
  '> ',
  '\\',
  '&amp;',
  '<',
  '\n',
  '\n\n',
  '---',
  '```',
  'é',
  '[b]',
  "''",
  '[[P]]',
  '=',
];
const COMMANDS = [
  'bold',
  'italic',
  'strike',
  'code',
  'paragraph',
  'heading-1',
  'heading-2',
  'bullet-list',
  'ordered-list',
  'task-list-item',
  'toggle-task',
  'blockquote',
  'code-block',
  'horizontal-rule',
  'hard-break',
  'sink-list-item',
  'lift-list-item',
  'undo',
  'redo',
] as const;

/** The size of the document: the last position of its content, as select-all gives it. */
const size = (engine: EditorEngine) => {
  engine.exec('select-all');
  return Math.max(engine.selection.anchor, engine.selection.head);
};

const cases: [TextType, string][] = [
  [markdown, markdownDocument(6)],
  [markdown, '- a\n- b\n\n1. c\n\n> q\nlazy\n\n```\ncode\n```\n\n- [ ] task\n\ntext'],
  [plain, 'one\ntwo\n\nthree'],
  [bbcode, bbcodeThread(4)],
  [wiki, wikiArticle(3)],
  [html, '<p>a <b>b</b></p><ul><li>c</li></ul>'],
  [rtf, '{\\rtf1 a\\par \\b b\\b0\\par}'],
];

describe('the value written again from the blocks kept', () => {
  it.each(cases.map(([type, value], index) => [`${type.name} ${index}`, type, value] as const))(
    'is the value written whole, after each edit: %s',
    (_name, type, value) => {
      const next = random(value.length);
      const engine = new EditorEngine({ textType: type, value });
      // The content the value was set to: its value is that string, as it was set (not written), until an edit changes it.
      let set = engine.snapshot();
      let compared = 0;
      for (let step = 0; step < 300; step++) {
        const roll = next();
        const end = size(engine);
        const at = Math.floor(next() * (end + 1));
        if (roll < 0.55)
          engine.apply([
            { op: 'select', anchor: at },
            { op: 'insertText', text: TEXTS[Math.floor(next() * TEXTS.length)] },
          ]);
        else if (roll < 0.65)
          engine.apply([
            { op: 'select', anchor: at, head: Math.min(end, at + Math.floor(next() * 12)) },
            { op: 'insertText', text: '' },
          ]);
        else if (roll < 0.7) engine.apply([{ op: 'select', anchor: at }, { op: 'splitBlock' }]);
        else {
          engine.apply([{ op: 'select', anchor: at, head: Math.min(end, at + Math.floor(next() * 20)) }]);
          engine.exec(COMMANDS[Math.floor(next() * COMMANDS.length)]);
        }
        if (engine.differsFrom(set)) {
          expect(engine.getValue(), `step ${step}`).toBe(writeValue(type, engine.getDocument()));
          compared++;
        }
        // Now and then a value set from code, then edited again: the kept blocks are those of the new document.
        if (step % 97 === 96) {
          engine.setValue(writeValue(type, readValue(type, engine.getValue())));
          set = engine.snapshot();
        }
      }
      expect(compared).toBeGreaterThan(150);
      // 300 edits of a document of a few hundred lines, each written whole to compare: seconds on a busy machine.
    },
    20_000,
  );
});
