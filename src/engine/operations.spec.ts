import { describe, expect, it } from 'vitest';
import type { CommandSpec, EditorContext, KmElementNode, TextType } from '../core';
import { markdown } from '../../test/fixtures/text-types';
import { EditorEngine } from './editor';

// The edit operations of KM-10 (marks, block types, wrapping, lift and sink, attributes) and commands as functions, on
// the Markdown fixture: the values say what the document became.

/** Where a text starts and ends in a document (ProseMirror positions), the `occurrence`-th time it is there. */
const find = (engine: EditorEngine, needle: string, occurrence = 0): [number, number] => {
  const found: [number, number][] = [];
  // Returns where the node ends.
  const walk = (node: KmElementNode, start: number): number => {
    const spec = engine.schema.nodes[node.type];
    if (node.type !== 'doc' && spec.isLeaf) return start + 1;
    let position = node.type === 'doc' ? start : start + 1;
    if (spec.isTextblock) {
      // The text of the textblock, with the position of each character, to find the needle across marks and atoms.
      let text = '';
      const at: number[] = [];
      for (const child of node.content ?? []) {
        const content = 'text' in child ? child.text : '\uFFFC';
        for (let index = 0; index < content.length; index++) at.push(position + index);
        text += content;
        position += content.length;
      }
      for (let index = text.indexOf(needle); index >= 0; index = text.indexOf(needle, index + 1)) found.push([at[index], at[index + needle.length - 1] + 1]);
    } else {
      for (const child of node.content ?? []) position = walk(child as KmElementNode, position);
    }
    return node.type === 'doc' ? position : position + 1;
  };
  walk(engine.getDocument(), 0);
  const result = found[occurrence];
  if (!result || !needle) throw new Error(`"${needle}" is not in the document`);
  return result;
};

/** An engine of the Markdown fixture with a value, and helpers to select and run commands. */
const create = (value: string, textType: TextType = markdown) => {
  const engine = new EditorEngine({ textType, value });
  const select = (needle: string, to?: string) => {
    const [from, end] = find(engine, needle);
    const head = to === undefined ? end : find(engine, to)[1];
    expect(engine.apply([{ op: 'select', anchor: from, head }])).toBe(true);
  };
  /** Puts the caret in a text: before it, or after it with `after`. */
  const caret = (needle: string, after = false) => {
    const [from, to] = find(engine, needle);
    expect(engine.apply([{ op: 'select', anchor: after ? to : from }])).toBe(true);
  };
  return { engine, select, caret, value: () => engine.getValue() };
};

describe('marks', () => {
  it('adds a mark to a range, and removes it where the whole range has it', () => {
    const { engine, select, value } = create('one two three');
    select('two');
    expect(engine.exec('bold')).toBe(true);
    expect(value()).toBe('one **two** three');
    expect(engine.commandStates(['bold']).bold.active).toBe(true);
    expect(engine.exec('bold')).toBe(true);
    expect(value()).toBe('one two three');
  });

  it('adds the mark where a range has it only in part, and keeps the spaces at its edges out of it', () => {
    const { engine, select, value } = create('one **two** three');
    select('two', 'thr');
    expect(engine.commandStates(['bold']).bold.active).toBe(false);
    engine.exec('bold');
    expect(value()).toBe('one **two thr**ee');
    select(' two ');
    engine.exec('italic');
    expect(value()).toBe('one ***two* thr**ee');
  });

  it('marks a range across blocks, in each textblock it touches', () => {
    const { engine, select, value } = create('# Title\n\nfirst\n\n- item');
    select('tle', 'ite');
    engine.exec('italic');
    expect(value()).toBe('# Ti*tle*\n\n*first*\n\n- *ite*m');
  });

  it('at a caret, toggles the marks of what is typed next (stored marks)', () => {
    const { engine, caret, value } = create('ab');
    caret('b');
    expect(engine.canExec('bold')).toBe(true);
    engine.exec('bold');
    expect(engine.selectionInfo.marks).toEqual(['bold']);
    expect(engine.commandStates(['bold']).bold.active).toBe(true);
    expect(value()).toBe('ab');
    engine.apply([{ op: 'insertText', text: 'X' }]);
    expect(value()).toBe('a**X**b');
    // Inside bold text, the toggle takes the mark off what comes next.
    engine.exec('bold');
    expect(engine.selectionInfo.marks).toEqual([]);
    engine.apply([{ op: 'insertText', text: 'y' }]);
    expect(value()).toBe('a**X**yb');
  });

  it('gives a mark the arguments of the command as attributes, and does not make one without its required attributes', () => {
    const { engine, select, value } = create('see this');
    select('this');
    // From code it needs the URL; it could run with one, which is what the toolbar button tells.
    expect(engine.canExec('link')).toBe(true);
    expect(engine.exec('link')).toBe(false);
    expect(engine.exec('link', { href: 'https://example.org' })).toBe(true);
    expect(value()).toBe('see [this](https://example.org)');
    expect(engine.commandStates(['link']).link).toEqual({ enabled: true, active: true, toggle: true });
    // Set again, not toggled: the link is edited. `unlink` takes it off.
    expect(engine.exec('link', { href: 'https://other.example' })).toBe(true);
    expect(value()).toBe('see [this](https://other.example)');
    expect(engine.exec('unlink')).toBe(true);
    expect(value()).toBe('see this');
    expect(engine.canExec('unlink')).toBe(false);
  });

  it('acts on the whole link under a caret (extend), and not at all on a caret outside a link', () => {
    const { engine, caret, value } = create('aa [link text](https://a.example) bb');
    caret('aa');
    expect(engine.canExec('link')).toBe(false);
    expect(engine.exec('link', { href: 'https://x.example' })).toBe(false);
    caret('link');
    expect(engine.exec('link', { href: 'https://b.example' })).toBe(true);
    expect(value()).toBe('aa [link text](https://b.example) bb');
    caret('link text', true);
    expect(engine.exec('unlink')).toBe(true);
    expect(value()).toBe('aa link text bb');
  });

  it('keeps two links side by side apart, and edits one run only', () => {
    const { engine, caret, value } = create('[one](https://a.example)[two](https://b.example)');
    caret('one');
    expect(engine.exec('link', { href: 'https://c.example' })).toBe(true);
    expect(value()).toBe('[one](https://c.example)[two](https://b.example)');
  });

  it('asks for the arguments of a command with a prompt, with the values of the link under the selection', () => {
    const { engine, select, caret } = create('see [this](https://a.example) ok');
    select('see ');
    const request = engine.promptRequest('link');
    expect(request).toMatchObject({ command: 'link', editing: false });
    expect(request?.fields.map(field => [field.name, field.kind, field.value])).toEqual([['href', 'url', '']]);
    expect(request?.remove).toBeUndefined();
    caret('this');
    expect(engine.promptRequest('link')).toMatchObject({
      editing: true,
      fields: [{ name: 'href', value: 'https://a.example' }],
      remove: { command: 'unlink', label: 'removeLink' },
    });
    // Given what it asks for, or not a command that asks: nothing to ask.
    expect(engine.promptRequest('link', { href: 'https://c.example' })).toBeUndefined();
    expect(engine.promptRequest('bold')).toBeUndefined();
    // A caret outside a link cannot make one: nothing to ask either.
    caret('ok');
    expect(engine.promptRequest('link')).toBeUndefined();
  });

  it('adds and removes marks with addMark and removeMark; removeMark does not apply where the mark is not', () => {
    const { engine, select, caret, value } = create('one two');
    select('one');
    expect(engine.apply([{ op: 'addMark', mark: 'link', attrs: { href: 'u' } }])).toBe(true);
    expect(value()).toBe('[one](u) two');
    expect(engine.apply([{ op: 'addMark', mark: 'bold' }])).toBe(true);
    expect(engine.apply([{ op: 'addMark', mark: 'bold' }])).toBe(true);
    expect(value()).toBe('**[one](u)** two');
    select('ne');
    expect(engine.apply([{ op: 'removeMark', mark: 'link' }])).toBe(true);
    expect(value()).toBe('**[o](u)ne** two');
    select('two');
    expect(engine.apply([{ op: 'removeMark', mark: 'bold' }])).toBe(false);
    caret('two');
    expect(engine.apply([{ op: 'addMark', mark: 'italic' }])).toBe(true);
    expect(engine.selectionInfo.marks).toEqual(['italic']);
    expect(engine.apply([{ op: 'removeMark', mark: 'italic' }])).toBe(true);
    expect(engine.selectionInfo.marks).toEqual([]);
    expect(engine.apply([{ op: 'removeMark', mark: 'italic' }])).toBe(false);
    expect(engine.apply([{ op: 'addMark', mark: 'nothing' }])).toBe(false);
  });

  it('does not apply a mark where the block does not allow marks (a code block)', () => {
    const { engine, select, caret } = create('```\ncode\n```');
    select('code');
    expect(engine.canExec('bold')).toBe(false);
    expect(engine.apply([{ op: 'addMark', mark: 'bold' }])).toBe(false);
    caret('code');
    expect(engine.exec('bold')).toBe(false);
  });
});

describe('block types', () => {
  it('sets the type of every selected textblock, and toggles it back to the default block', () => {
    const { engine, select, caret, value } = create('one\n\ntwo\n\nthree');
    select('one', 'two');
    expect(engine.exec('heading-2')).toBe(true);
    expect(value()).toBe('## one\n\n## two\n\nthree');
    expect(engine.commandStates(['heading-2', 'heading-1'])).toMatchObject({ 'heading-2': { active: true }, 'heading-1': { active: false } });
    // Another level: the level changes.
    caret('two');
    engine.exec('heading-1');
    expect(value()).toBe('## one\n\n# two\n\nthree');
    engine.exec('heading-1');
    expect(value()).toBe('## one\n\ntwo\n\nthree');
    // Some of them only: all of them get it.
    select('one', 'two');
    engine.exec('heading-2');
    expect(value()).toBe('## one\n\n## two\n\nthree');
    engine.exec('heading-2');
    expect(value()).toBe('one\n\ntwo\n\nthree');
  });

  it('sets a block with setBlock, which does not toggle; a block that is already of that type cannot be set again', () => {
    const { engine, caret, value } = create('# one');
    caret('one');
    expect(engine.apply([{ op: 'setBlock', block: 'heading', attrs: { level: 3 } }])).toBe(true);
    expect(value()).toBe('### one');
    expect(engine.exec('paragraph')).toBe(true);
    expect(value()).toBe('one');
    expect(engine.canExec('paragraph')).toBe(false);
    expect(engine.apply([{ op: 'setBlock', block: 'blockquote' }])).toBe(false);
    expect(engine.apply([{ op: 'setBlock', block: 'nothing' }])).toBe(false);
    expect(engine.apply([{ op: 'setBlock', block: 'heading', attrs: { level: 9 } }])).toBe(false);
  });

  it('turns hard breaks into the line ends of a code block, and back', () => {
    const { engine, caret, value } = create('a\\\nb');
    expect((engine.getDocument().content[0] as KmElementNode).content?.map(node => node.type)).toEqual(['text', 'hardBreak', 'text']);
    caret('a');
    expect(engine.exec('code-block')).toBe(true);
    expect(engine.getDocument().content[0]).toEqual({ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'a\nb' }] });
    expect(value()).toBe('```\na\nb\n```');
    expect(engine.exec('code-block')).toBe(true);
    expect(value()).toBe('a\\\nb');
  });

  it('does not set a block where its parent does not allow it (a list item starts with a paragraph)', () => {
    const { engine, caret, value } = create('- item');
    caret('item');
    expect(engine.canExec('heading-1')).toBe(false);
    expect(engine.exec('heading-1')).toBe(false);
    expect(value()).toBe('- item');
  });
});

describe('wrapping', () => {
  it('wraps the selected blocks in a list, lifts them out of it, and switches the kind of list', () => {
    const { engine, select, value } = create('one\n\ntwo\n\nthree');
    select('one', 'two');
    expect(engine.exec('bullet-list')).toBe(true);
    expect(value()).toBe('- one\n- two\n\nthree');
    expect(engine.commandStates(['bullet-list', 'ordered-list'])).toMatchObject({ 'bullet-list': { active: true }, 'ordered-list': { active: false } });
    expect(engine.exec('ordered-list')).toBe(true);
    expect(value()).toBe('1. one\n2. two\n\nthree');
    expect(engine.commandStates(['bullet-list', 'ordered-list'])).toMatchObject({ 'bullet-list': { active: false }, 'ordered-list': { active: true } });
    expect(engine.exec('ordered-list')).toBe(true);
    expect(value()).toBe('one\n\ntwo\n\nthree');
  });

  it('keeps the attributes the other kind of list has too, and changes the nearest list only', () => {
    const { engine, caret, value } = create('3. one\n4. two\n   - inner');
    caret('inner');
    engine.exec('ordered-list');
    expect(value()).toBe('3. one\n4. two\n   1. inner');
    caret('one');
    engine.exec('bullet-list');
    expect(value()).toBe('- one\n- two\n  1. inner');
    engine.exec('ordered-list');
    expect(value()).toBe('1. one\n2. two\n   1. inner');
  });

  it('lifts one level out of a list of the same kind, the item and what it holds', () => {
    const { engine, caret, value } = create('- one\n  - inner\n- two');
    caret('inner');
    expect(engine.exec('bullet-list')).toBe(true);
    expect(value()).toBe('- one\n- inner\n- two');
  });

  it('wraps blocks in a blockquote, and lifts them out of it, from anywhere inside it', () => {
    const { engine, select, caret, value } = create('one\n\n- two');
    select('one', 'two');
    expect(engine.exec('blockquote')).toBe(true);
    expect(value()).toBe('> one\n>\n> - two');
    caret('two');
    expect(engine.commandStates(['blockquote']).blockquote.active).toBe(true);
    expect(engine.exec('blockquote')).toBe(true);
    expect(value()).toBe('> one\n\n- two');
  });

  it('wraps a list item paragraph in a blockquote inside the item, where the item allows it', () => {
    const { engine, caret, value } = create('- one\n\n  two');
    caret('two');
    expect(engine.exec('blockquote')).toBe(true);
    expect(value()).toBe('- one\n\n  > two');
  });

  it('quotes the list around the first paragraph of an item, which cannot be quoted alone', () => {
    const { engine, caret, value } = create('- one\n- two');
    caret('one');
    expect(engine.exec('blockquote')).toBe(true);
    expect(value()).toBe('> - one\n> - two');
    expect(engine.exec('blockquote')).toBe(true);
    expect(value()).toBe('- one\n- two');
  });

  it('does not wrap in a textblock, a leaf or what the schema does not have', () => {
    const { engine, caret } = create('one');
    caret('one');
    expect(engine.apply([{ op: 'toggleWrap', block: 'paragraph' }])).toBe(false);
    expect(engine.apply([{ op: 'toggleWrap', block: 'hardBreak' }])).toBe(false);
    expect(engine.apply([{ op: 'toggleWrap', block: 'nothing' }])).toBe(false);
    expect(engine.apply([{ op: 'toggleWrap', block: 'doc' }])).toBe(false);
  });
});

describe('lift and sink', () => {
  it('sinks a list item into the one before it, and not the first item of a list', () => {
    const { engine, caret, value } = create('- one\n- two\n- three');
    caret('one');
    expect(engine.canExec('sink-list-item')).toBe(false);
    caret('two');
    expect(engine.exec('sink-list-item')).toBe(true);
    expect(value()).toBe('- one\n  - two\n- three');
    // The first item of the nested list cannot go deeper.
    expect(engine.exec('sink-list-item')).toBe(false);
    caret('three');
    expect(engine.exec('sink-list-item')).toBe(true);
    expect(value()).toBe('- one\n  - two\n  - three');
    expect(engine.exec('sink-list-item')).toBe(true);
    expect(value()).toBe('- one\n  - two\n    - three');
  });

  it('sinks several selected items at once', () => {
    const { engine, select, value } = create('- one\n- two\n- three');
    select('two', 'three');
    expect(engine.exec('sink-list-item')).toBe(true);
    expect(value()).toBe('- one\n  - two\n  - three');
  });

  it('lifts a nested item one level, then out of the list, and stops there', () => {
    const { engine, caret, value } = create('- one\n  - two');
    caret('two');
    expect(engine.exec('lift-list-item')).toBe(true);
    expect(value()).toBe('- one\n- two');
    expect(engine.exec('lift-list-item')).toBe(true);
    expect(value()).toBe('- one\n\ntwo');
    expect(engine.canExec('lift-list-item')).toBe(false);
    expect(engine.apply([{ op: 'lift' }])).toBe(false);
  });

  it('lifts the middle item of a list out of it, splitting the list', () => {
    const { engine, caret, value } = create('1. one\n2. two\n3. three');
    caret('two');
    expect(engine.apply([{ op: 'lift' }])).toBe(true);
    expect(value()).toBe('1. one\n\ntwo\n\n1. three');
  });

  it('lifts a block out of a blockquote; sink applies to list items only', () => {
    const { engine, caret, value } = create('> one\n>\n> two');
    caret('two');
    expect(engine.apply([{ op: 'sink' }])).toBe(false);
    expect(engine.apply([{ op: 'lift' }])).toBe(true);
    expect(value()).toBe('> one\n\ntwo');
  });
});

describe('setAttrs', () => {
  it('sets attributes of the nearest block around the selection that has them', () => {
    const { engine, caret, value } = create('# one\n\n1. two');
    caret('one');
    expect(engine.apply([{ op: 'setAttrs', attrs: { level: 3 } }])).toBe(true);
    expect(value()).toBe('### one\n\n1. two');
    caret('two');
    expect(engine.apply([{ op: 'setAttrs', attrs: { start: 4 } }])).toBe(true);
    expect(value()).toBe('### one\n\n4. two');
  });

  it('sets attributes of the block at a position', () => {
    const { engine, value } = create('one\n\n```\ncode\n```');
    const [start] = find(engine, 'code');
    expect(engine.apply([{ op: 'setAttrs', attrs: { language: 'js' }, at: start - 1 }])).toBe(true);
    expect(value()).toBe('one\n\n```js\ncode\n```');
  });

  it('does not apply to a block without these attributes, to a value they do not allow, or at no node', () => {
    const { engine, caret } = create('# one');
    caret('one');
    expect(engine.apply([{ op: 'setAttrs', attrs: { level: 9 } }])).toBe(false);
    expect(engine.apply([{ op: 'setAttrs', attrs: { color: 'red' } }])).toBe(false);
    expect(engine.apply([{ op: 'setAttrs', attrs: { level: 2 }, at: 99 }])).toBe(false);
    expect(engine.apply([{ op: 'setAttrs', attrs: { level: 2 }, at: 1 }])).toBe(false);
    expect(engine.apply([{ op: 'setAttrs', attrs: { level: 2 }, at: 0 }])).toBe(true);
    expect(engine.getValue()).toBe('## one');
  });
});

describe('undo', () => {
  it('undoes each command in one step', () => {
    const { engine, select, caret, value } = create('one\n\ntwo\n\nthree');
    select('one', 'two');
    engine.exec('bullet-list');
    caret('two');
    engine.exec('sink-list-item');
    select('one');
    engine.exec('bold');
    caret('three');
    engine.exec('heading-1');
    engine.exec('blockquote');
    engine.apply([{ op: 'setAttrs', attrs: { level: 2 } }]);
    const steps = [
      '- **one**\n  - two\n\n> ## three',
      '- **one**\n  - two\n\n> # three',
      '- **one**\n  - two\n\n# three',
      '- **one**\n  - two\n\nthree',
      '- one\n  - two\n\nthree',
      '- one\n- two\n\nthree',
      'one\n\ntwo\n\nthree',
    ];
    expect(value()).toBe(steps[0]);
    for (const step of steps.slice(1)) {
      expect(engine.undo()).toBe(true);
      expect(value()).toBe(step);
    }
    expect(engine.undo()).toBe(false);
  });
});

describe('commands as functions', () => {
  const withCommands = (...commands: CommandSpec[]): TextType => ({ ...markdown, name: 'functions', commands: [...(markdown.commands ?? []), ...commands] });

  it('applies the edits of a function as one transaction, one undo step', () => {
    const type = withCommands({
      id: 'title',
      run: (context, args) =>
        context.apply([{ op: 'insertText', text: String(args?.text ?? 'Title') }]) && context.exec('heading-1') && context.apply([{ op: 'splitBlock', block: 'paragraph' }]),
    });
    const { engine, value } = create('', type);
    expect(engine.exec('title', { text: 'Hello' })).toBe(true);
    expect(engine.getDocument().content.map(block => block.type)).toEqual(['heading', 'paragraph']);
    expect(value()).toBe('# Hello');
    expect(engine.selectionInfo.block.type).toBe('paragraph');
    engine.undo();
    expect(value()).toBe('');
  });

  it('changes nothing when the function returns false, whatever it applied', () => {
    const type = withCommands({ id: 'half', run: context => context.apply([{ op: 'insertText', text: 'x' }]) && false });
    const { engine, value } = create('a', type);
    // It can run (a function is not run to tell): it is its run that does nothing.
    expect(engine.canExec('half')).toBe(true);
    expect(engine.exec('half')).toBe(false);
    expect(value()).toBe('a');
    expect(engine.undo()).toBe(false);
  });

  it('sees the edits made so far through the context, all or nothing for each apply', () => {
    const seen: unknown[] = [];
    const type = withCommands({
      id: 'inspect',
      run: context => {
        seen.push(context.textBefore());
        context.apply([{ op: 'insertText', text: 'xyz' }]);
        seen.push(context.textBefore(), context.textBefore(2), context.selection.head, context.is({ block: 'paragraph' }));
        // An apply that does not apply changes nothing: the text inserted before its failing operation is not there.
        seen.push(context.apply([{ op: 'insertText', text: '!' }, { op: 'sink' }]), context.textBefore());
        seen.push(context.textBetween(0, 99), context.getDocument().content?.length, context.canExec('bold'), context.canExec('sink-list-item'));
        return true;
      },
    });
    const { engine, caret, value } = create('ab\n\ncd', type);
    caret('b');
    expect(engine.exec('inspect')).toBe(true);
    expect(seen).toEqual(['a', 'axyz', 'yz', 5, true, false, 'axyz', 'axyzb\ncd', 2, true, false]);
    expect(value()).toBe('axyzb\n\ncd');
  });

  it('gives the context of the editor: its type, mode, read-only state, host, and atoms as U+FFFC before the caret', () => {
    let context: EditorContext | undefined;
    const type = withCommands({ id: 'look', run: given => ((context = given), true) });
    const host = {} as HTMLElement;
    const engine = new EditorEngine({ textType: type, value: 'a\\\nb', host });
    engine.apply([{ op: 'select', anchor: 4 }]);
    engine.setEditable(false);
    engine.exec('look');
    expect(context).toMatchObject({ host, textType: 'functions', mode: 'rich', readOnly: true });
    expect(context?.textBefore()).toBe('a\uFFFCb');
    expect(context?.textBetween(0, 4)).toBe('a\nb');
  });

  it('acts on the editor once the function is done (an edit after a dialog): one transaction for each apply', () => {
    let later: EditorContext | undefined;
    const type = withCommands({ id: 'dialog', run: context => ((later = context), true) });
    const { engine, value } = create('a', type);
    engine.exec('dialog');
    engine.apply([{ op: 'select', anchor: 2 }]);
    expect(later?.selection.head).toBe(2);
    expect(later?.apply([{ op: 'insertText', text: 'b' }])).toBe(true);
    expect(later?.exec('bold')).toBe(true);
    expect(value()).toBe('ab');
    later?.apply([{ op: 'insertText', text: 'c' }]);
    expect(value()).toBe('ab**c**');
    engine.undo();
    expect(value()).toBe('ab');
  });

  it('evaluates isActive and isEnabled functions, and stops a command that runs itself', () => {
    const type = withCommands(
      {
        id: 'in-heading',
        run: [{ op: 'insertText', text: '-' }],
        isEnabled: context => context.selection.block.type === 'heading',
        isActive: context => context.is({ mark: 'bold' }),
      },
      { id: 'loop', run: context => context.exec('loop') },
    );
    const { engine, caret } = create('# **one**\n\ntwo', type);
    caret('one', true);
    expect(engine.commandStates(['in-heading', 'loop'])).toEqual({
      'in-heading': { enabled: true, active: true, toggle: true },
      'loop': { enabled: true, active: false, toggle: false },
    });
    caret('two');
    expect(engine.commandStates(['in-heading'])['in-heading']).toEqual({ enabled: false, active: false, toggle: true });
    expect(engine.exec('loop')).toBe(false);
  });

  it('does not run a function to tell whether it can run: the toolbar asks at each move of the caret', () => {
    let runs = 0;
    const type = withCommands(
      { id: 'dialog', run: () => (runs++, true) },
      { id: 'in-heading', run: () => (runs++, true), isEnabled: context => context.selection.block.type === 'heading' },
    );
    const { engine, caret } = create('# one\n\ntwo', type);
    caret('two');
    expect(engine.commandStates(['dialog', 'in-heading'])).toMatchObject({ 'dialog': { enabled: true }, 'in-heading': { enabled: false } });
    expect(engine.canExec('dialog')).toBe(true);
    caret('one');
    expect(engine.canExec('in-heading')).toBe(true);
    expect(runs).toBe(0);
    expect(engine.exec('in-heading')).toBe(true);
    expect(runs).toBe(1);
  });

  it('gives isActive and isEnabled a context that never edits, even kept for later', () => {
    const kept: EditorContext[] = [];
    const type = withCommands({
      id: 'watch',
      run: [{ op: 'insertText', text: '!' }],
      isEnabled: context => (kept.push(context), context.apply([{ op: 'insertText', text: 'Z' }])),
      isActive: context => (kept.push(context), context.exec('bold')),
    });
    const { engine, value } = create('hello', type);
    expect(engine.commandStates(['watch'])).toEqual({ watch: { enabled: true, active: true, toggle: true } });
    expect(value()).toBe('hello');
    expect(kept.length).toBe(2);
    for (const context of kept) {
      expect(
        context.apply([
          { op: 'select', anchor: 1 },
          { op: 'insertText', text: 'Z' },
        ]),
      ).toBe(false);
      expect(context.exec('bold')).toBe(false);
    }
    expect(value()).toBe('hello');
    expect(engine.undo()).toBe(false);
  });

  it('can be made of select-all, not of undo, redo or the source view', () => {
    const type = withCommands({ id: 'all-bold', run: context => context.exec('select-all') && context.exec('bold') }, { id: 'undo-twice', run: context => context.exec('undo') });
    const { engine, value } = create('a\n\nb', type);
    expect(engine.exec('all-bold')).toBe(true);
    expect(value()).toBe('**a**\n\n**b**');
    expect(engine.canExec('undo')).toBe(true);
    expect(engine.exec('undo-twice')).toBe(false);
  });
});
