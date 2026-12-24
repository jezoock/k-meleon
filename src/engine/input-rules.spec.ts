import { describe, expect, it } from 'vitest';
import { baseKeymap } from 'prosemirror-commands';
import { history, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { splitListItem } from 'prosemirror-schema-list';
import { undoInputRule } from 'prosemirror-inputrules';
import { EditorState, Selection, TextSelection } from 'prosemirror-state';
import type { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { InputRule } from '../core';
import { inputRulesOf, syntaxInputRules } from '../core/input-rules';
import { readValue } from '../core/format';
import { markdown } from '../types/markdown';
import { fromEngineDocument, toEngineDocument } from './document';
import { inputRulesPlugins } from './input-rules';
import { compileSchema } from './schema';

const schema = compileSchema(markdown);

/** A typing session without a view: ProseMirror's own paths (`handleTextInput`, keys) are called with a view that has a state. */
const session = (source = '', rules: readonly InputRule[] = inputRulesOf(markdown)) => {
  const plugins: Plugin[] = [history(), ...inputRulesPlugins(schema, rules), keymap({ Enter: splitListItem(schema.nodes.listItem) }), keymap(baseKeymap)];
  let state = EditorState.create({ doc: toEngineDocument(schema, readValue(markdown, source)).node, plugins });
  state = state.apply(state.tr.setSelection(Selection.atEnd(state.doc)));
  const view = {
    get state() {
      return state;
    },
    dispatch: (tr: ReturnType<EditorState['apply']> extends never ? never : Parameters<EditorState['apply']>[0]) => {
      state = state.apply(tr);
    },
    composing: false,
    endOfTextblock: () => false,
    someProp: (name: string, run: (value: unknown) => unknown) => {
      for (const plugin of plugins) {
        const value = (plugin.props as Record<string, unknown>)[name];
        if (value) {
          const result = run(value);
          if (result) return result;
        }
      }
      return undefined;
    },
  } as unknown as EditorView;
  const typeChar = (char: string) => {
    const { from, to } = state.selection;
    if (view.someProp('handleTextInput', (handle: unknown) => (handle as (...args: unknown[]) => boolean)(view, from, to, char))) return;
    state = state.apply(state.tr.insertText(char, from, to));
  };
  const key = (name: string) => {
    const event = { key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined } as unknown as KeyboardEvent;
    return !!view.someProp('handleKeyDown', (handle: unknown) => (handle as (...args: unknown[]) => boolean)(view, event));
  };
  return {
    type: (text: string) => [...text].forEach(typeChar),
    key,
    undo: () => undo(state, tr => (state = state.apply(tr))),
    select: (from: number, to = from) => (state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))),
    get state() {
      return state;
    },
    get json() {
      return fromEngineDocument(state.doc).content ?? [];
    },
  };
};

const block = (type: string, content: unknown[] = [], attrs?: object) => ({ type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) });
const text = (value: string, ...marks: { type: string; attrs?: object }[]) => ({ type: 'text', text: value, ...(marks.length ? { marks } : {}) });

describe('the input rules of a syntax', () => {
  const rules = syntaxInputRules(markdown.syntax);

  it('derives the prefix, fence and delimiter rules marked inputRule', () => {
    const by = (predicate: (rule: InputRule) => boolean) => rules.filter(predicate).map(rule => rule.match);
    expect(by(rule => 'setBlock' in rule && rule.setBlock === 'heading')).toEqual(['^(#{1,6})[ \\u00a0]']);
    expect(by(rule => 'wrap' in rule && rule.wrap === 'bulletList')).toEqual(['^\\-[ \\u00a0]', '^\\*[ \\u00a0]', '^\\+[ \\u00a0]']);
    expect(by(rule => 'wrap' in rule && rule.wrap === 'orderedList')).toEqual(['^([0-9]{1,9})\\.[ \\u00a0]', '^([0-9]{1,9})\\)[ \\u00a0]']);
    expect(by(rule => 'wrap' in rule && rule.wrap === 'blockquote')).toEqual(['^>[ \\u00a0]']);
    expect(rules.filter(rule => 'setBlock' in rule && rule.setBlock === 'codeBlock').map(rule => rule.trigger ?? 'text')).toEqual(['text', 'enter', 'text', 'enter']);
    expect(rules.filter(rule => 'mark' in rule).map(rule => ('mark' in rule ? rule.mark : ''))).toEqual(['bold', 'bold', 'strike', 'italic', 'italic']);
  });

  it('does not derive rules from a rule that is not marked, or is read only', () => {
    const syntax = {
      blocks: [
        { kind: 'prefix', block: 'heading', prefix: '# ' },
        { kind: 'prefix', block: 'heading', prefix: '## ', inputRule: true, readOnly: true },
      ],
      marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '**' }],
    } as const;
    expect(syntaxInputRules(syntax as never)).toEqual([]);
  });

  it('puts the rules of the type before the ones of its syntax', () => {
    const own: InputRule = { match: '--', text: '—' };
    expect(inputRulesOf({ ...markdown, inputRules: [own] })[0]).toBe(own);
  });
});

describe('input rules in the rich view', () => {
  describe('prefix rules', () => {
    it.each([1, 2, 3, 4, 5, 6])('makes a heading of level %i', level => {
      const typing = session();
      typing.type(`${'#'.repeat(level)} Title`);
      expect(typing.json).toEqual([block('heading', [text('Title')], { level })]);
    });

    it('does not make a heading of seven hashes, or without the space', () => {
      const typing = session();
      typing.type('####### x');
      expect(typing.json).toEqual([block('paragraph', [text('####### x')])]);
      const other = session();
      other.type('#hashtag');
      expect(other.json).toEqual([block('paragraph', [text('#hashtag')])]);
    });

    it('wraps in a bullet list with -, * and +', () => {
      for (const marker of ['-', '*', '+']) {
        const typing = session();
        typing.type(`${marker} item`);
        expect(typing.json, marker).toEqual([block('bulletList', [block('listItem', [block('paragraph', [text('item')])], { checked: null })], { tight: true })]);
      }
    });

    it('wraps in an ordered list, with its start number', () => {
      const one = session();
      one.type('1. a');
      expect(one.json).toEqual([block('orderedList', [block('listItem', [block('paragraph', [text('a')])], { checked: null })], { start: 1, tight: true })]);
      const five = session();
      five.type('5) b');
      expect(five.json).toEqual([block('orderedList', [block('listItem', [block('paragraph', [text('b')])], { checked: null })], { start: 5, tight: true })]);
    });

    it('converts when a no-break space is typed, as Chrome does where a space would collapse', () => {
      const heading = session();
      heading.type('#\u00a0Title');
      expect(heading.json).toEqual([block('heading', [text('Title')], { level: 1 })]);
      const bullet = session();
      bullet.type('-\u00a0item');
      expect(bullet.json).toEqual([block('bulletList', [block('listItem', [block('paragraph', [text('item')])], { checked: null })], { tight: true })]);
      const numbered = session();
      numbered.type('3.\u00a0c');
      expect(numbered.json).toEqual([block('orderedList', [block('listItem', [block('paragraph', [text('c')])], { checked: null })], { start: 3, tight: true })]);
      const fence = session();
      fence.type('```js\u00a0');
      expect(fence.json).toEqual([block('codeBlock', [], { language: 'js', info: null })]);
    });

    it('wraps in a blockquote', () => {
      const typing = session();
      typing.type('> quoted');
      expect(typing.json).toEqual([block('blockquote', [block('paragraph', [text('quoted')])])]);
    });

    it('applies in the middle of a document, only at the start of a paragraph', () => {
      const typing = session('one');
      typing.key('Enter');
      typing.type('## two');
      expect(typing.json).toEqual([block('paragraph', [text('one')]), block('heading', [text('two')], { level: 2 })]);
      const inside = session();
      inside.type('a ## b');
      expect(inside.json).toEqual([block('paragraph', [text('a ## b')])]);
    });

    it('joins the list that comes before when it goes on', () => {
      const typing = session('- a');
      typing.key('Enter');
      typing.key('Enter');
      expect(typing.json.map(node => node.type)).toEqual(['bulletList', 'paragraph']);
      typing.type('- b');
      expect(typing.json).toEqual([
        block('bulletList', [block('listItem', [block('paragraph', [text('a')])], { checked: null }), block('listItem', [block('paragraph', [text('b')])], { checked: null })], {
          tight: true,
        }),
      ]);
    });

    it('makes an ordered list go on only when the number is the next one', () => {
      const next = session('1. a');
      next.key('Enter');
      next.key('Enter');
      next.type('2. b');
      expect(next.json.map(node => node.type)).toEqual(['orderedList']);
      const other = session('1. a');
      other.key('Enter');
      other.key('Enter');
      other.type('7. b');
      expect(other.json.map(node => node.type)).toEqual(['orderedList', 'orderedList']);
    });

    it('makes a nested list in a list item', () => {
      const typing = session('- a');
      typing.key('Enter');
      typing.type('- b');
      expect(JSON.stringify(typing.json)).toContain('"bulletList"');
    });
  });

  describe('fence rules', () => {
    it('makes a code block with ``` and a space', () => {
      const typing = session();
      typing.type('``` ');
      expect(typing.json).toEqual([block('codeBlock', [], { language: null, info: null })]);
    });

    it('makes a code block with its language, with a space or Enter', () => {
      const withSpace = session();
      withSpace.type('```js ');
      expect(withSpace.json).toEqual([block('codeBlock', [], { language: 'js', info: null })]);
      const withEnter = session();
      withEnter.type('```ts');
      expect(withEnter.key('Enter')).toBe(true);
      expect(withEnter.json).toEqual([block('codeBlock', [], { language: 'ts', info: null })]);
    });

    it('makes a code block with ~~~, and a longer fence', () => {
      const tildes = session();
      tildes.type('~~~');
      tildes.key('Enter');
      expect(tildes.json).toEqual([block('codeBlock', [], { language: null, info: null })]);
      const four = session();
      four.type('````');
      four.key('Enter');
      expect(four.json.map(node => node.type)).toEqual(['codeBlock']);
    });

    // The info string is the language of the block, which is one token (`format: 'token'`).
    it('takes the first token of the info string as the language', () => {
      for (const [typed, language] of [
        ['```{r}', 'r'],
        ['```js,echo=false', 'js'],
        ['```{}', null],
      ] as const) {
        const fence = session();
        fence.type(typed);
        fence.key('Enter');
        expect(fence.json, typed).toEqual([block('codeBlock', [], { language, info: null })]);
      }
    });

    it('does not make a code block of two backticks, or on Enter in text that is not a fence', () => {
      const typing = session();
      typing.type('``');
      typing.key('Enter');
      expect(typing.json.map(node => node.type)).toEqual(['paragraph', 'paragraph']);
      const other = session();
      other.type('a ```');
      other.key('Enter');
      expect(other.json.map(node => node.type)).toEqual(['paragraph', 'paragraph']);
    });

    it('does not take Enter in the middle of the text', () => {
      const typing = session();
      typing.type('```js');
      typing.select(3);
      typing.key('Enter');
      expect(typing.json.map(node => node.type)).toEqual(['paragraph', 'paragraph']);
    });
  });

  describe('delimiter rules', () => {
    it('applies bold when the closing ** is typed', () => {
      const typing = session();
      typing.type('a **bold**');
      expect(typing.json).toEqual([block('paragraph', [text('a '), text('bold', { type: 'bold' })])]);
    });

    it.each([
      ['__bold__', 'bold'],
      ['~~gone~~', 'strike'],
      ['*it*', 'italic'],
      ['_it_', 'italic'],
    ])('applies the mark of %s', (source, mark) => {
      const typing = session();
      typing.type(source);
      expect(typing.json).toEqual([block('paragraph', [text(source.replace(/[*_~]/g, ''), { type: mark })])]);
    });

    it('keeps typing outside the mark after it', () => {
      const typing = session();
      typing.type('**bold** after');
      expect(typing.json).toEqual([block('paragraph', [text('bold', { type: 'bold' }), text(' after')])]);
    });

    it('does not fire * inside a ** that is still being typed', () => {
      const typing = session();
      typing.type('**bold*');
      expect(typing.json).toEqual([block('paragraph', [text('**bold*')])]);
      typing.type('*');
      expect(typing.json).toEqual([block('paragraph', [text('bold', { type: 'bold' })])]);
    });

    it('does not apply to delimiters around spaces, or inside words for underscores', () => {
      const spaces = session();
      spaces.type('** a **');
      expect(spaces.json).toEqual([block('paragraph', [text('** a **')])]);
      const word = session();
      word.type('snake_case_name');
      expect(word.json).toEqual([block('paragraph', [text('snake_case_name')])]);
    });

    it('does not close an underscore before a word character (the reading of Markdown does not either)', () => {
      const inside = session('_ab');
      inside.select(3);
      inside.type('_');
      expect(inside.json).toEqual([block('paragraph', [text('_a_b')])]);
      const before = session('_a b');
      before.select(3);
      before.type('_');
      expect(before.json).toEqual([block('paragraph', [text('a', { type: 'italic' }), text(' b')])]);
      const star = session('*ab');
      star.select(3);
      star.type('*');
      expect(star.json).toEqual([block('paragraph', [text('a', { type: 'italic' }), text('b')])]);
    });

    it('does not apply after a backslash', () => {
      const typing = session();
      typing.type('\\*a*');
      expect(typing.json).toEqual([block('paragraph', [text('\\*a*')])]);
    });

    it('applies in a heading and in a list item', () => {
      const typing = session();
      typing.type('# a **b**');
      expect(typing.json).toEqual([block('heading', [text('a '), text('b', { type: 'bold' })], { level: 1 })]);
    });

    it('does not apply in a code block or in inline code', () => {
      const code = session('```\nx\n```');
      code.type('**a**');
      expect(code.json).toEqual([block('codeBlock', [text('x**a**')], { language: null, info: null })]);
      const inline = session('`x`');
      inline.type('**a**');
      expect(JSON.stringify(inline.json)).not.toContain('bold');
    });

    it('does not make blocks in a code block', () => {
      const code = session('```\nx\n```');
      code.type('\n## - 1. ');
      expect(code.json).toEqual([block('codeBlock', [text('x\n## - 1. ')], { language: null, info: null })]);
    });
  });

  describe('Backspace and undo', () => {
    it('undoes a conversion with Backspace right after it', () => {
      const heading = session();
      heading.type('## ');
      expect(heading.json[0].type).toBe('heading');
      expect(heading.key('Backspace')).toBe(true);
      expect(heading.json).toEqual([block('paragraph', [text('## ')])]);
      heading.type('x');
      expect(heading.json).toEqual([block('paragraph', [text('## x')])]);
    });

    it('undoes a list, a quote, a mark and an Enter conversion with Backspace', () => {
      const list = session();
      list.type('- ');
      list.key('Backspace');
      expect(list.json).toEqual([block('paragraph', [text('- ')])]);
      const quote = session();
      quote.type('> ');
      quote.key('Backspace');
      expect(quote.json).toEqual([block('paragraph', [text('> ')])]);
      const bold = session();
      bold.type('**b**');
      bold.key('Backspace');
      expect(bold.json).toEqual([block('paragraph', [text('**b**')])]);
      const fence = session();
      fence.type('```js');
      fence.key('Enter');
      fence.key('Backspace');
      expect(fence.json).toEqual([block('paragraph', [text('```js')])]);
    });

    it('lets Backspace do its own work when no conversion was just made', () => {
      const typing = session();
      typing.type('## a');
      expect(typing.key('Backspace')).toBe(false);
    });

    it('is one undo step for a conversion: the typed characters before it stay', () => {
      const typing = session();
      typing.type('## ');
      typing.undo();
      expect(typing.json).toEqual([block('paragraph', [text('##')])]);
    });

    it('is one undo step for a conversion, and what is typed after it is another', () => {
      const typing = session();
      typing.type('## Title');
      typing.undo();
      expect(typing.json).toEqual([block('heading', [], { level: 2 })]);
      typing.undo();
      expect(typing.json[0].type).toBe('paragraph');
    });
  });

  describe('rules from any source', () => {
    it('compiles the explicit rules of a type: set a block, wrap, mark, text, with attributes from groups', () => {
      const rules: InputRule[] = [
        { match: '^(#{1,3})>', setBlock: 'heading', attrs: { level: { group: 1, as: 'length' } } },
        { match: '--', text: '—' },
        { match: '(?:^|\\s)@(\\w+) ', mark: 'bold', group: 1 },
        { match: '^int\\. ', ignoreCase: true, wrap: 'blockquote' },
      ];
      const heading = session('', rules);
      heading.type('##>x');
      expect(heading.json).toEqual([block('heading', [text('x')], { level: 2 })]);
      const dash = session('', rules);
      dash.type('a -- b');
      expect(dash.json).toEqual([block('paragraph', [text('a — b')])]);
      const upper = session('', rules);
      upper.type('INT. x');
      expect(upper.json).toEqual([block('blockquote', [block('paragraph', [text('x')])])]);
    });

    it('applies a rule only in the blocks it lists', () => {
      const rules: InputRule[] = [{ match: '--', text: '—', in: ['heading'] }];
      const paragraph = session('', rules);
      paragraph.type('--');
      expect(paragraph.json).toEqual([block('paragraph', [text('--')])]);
      const heading = session('# a ', rules);
      heading.type('--');
      expect(heading.json).toEqual([block('heading', [text('a—')], { level: 1 })]);
    });

    it('leaves out a rule of a block or a mark the schema does not have, and a pattern that does not compile', () => {
      const rules: InputRule[] = [
        { match: '^x ', setBlock: 'nothing' },
        { match: '(', text: '!' },
        { match: '--', text: '—' },
      ];
      const typing = session('', rules);
      typing.type('x --');
      expect(typing.json).toEqual([block('paragraph', [text('x —')])]);
    });

    it('returns no plugin without rules', () => {
      expect(inputRulesPlugins(schema, [])).toEqual([]);
    });

    it('undoes a text rule with Backspace', () => {
      const typing = session('', [{ match: '--', text: '—' }]);
      typing.type('a--');
      expect(typing.json).toEqual([block('paragraph', [text('a—')])]);
      typing.key('Backspace');
      expect(typing.json).toEqual([block('paragraph', [text('a--')])]);
    });
  });

  it('follows the type: another type has its own rules', () => {
    const empty = session('', []);
    empty.type('## a **b**');
    expect(empty.json).toEqual([block('paragraph', [text('## a **b**')])]);
    expect(undoInputRule).toBeDefined();
  });
});
