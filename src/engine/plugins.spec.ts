import { describe, expect, it, vi } from 'vitest';
import { EditorState } from 'prosemirror-state';
import type { Transaction } from 'prosemirror-state';
import type { EditorContext, EditorPlugin } from '../core';
import { readValue } from '../core/format';
import { markdown } from '../types/markdown';
import { markdownDocument } from '../../test/helpers/corpora';
import { toEngineDocument } from './document';
import { changedTextblock, EditorEngine, schemaOf } from './editor';
import { PluginRuntime } from './plugins';

// The plugins of the engine where no view is needed (KM-40): what the active plugins are (the host's, then the type's, each name
// once), their commands, bindings and input rules, and the decorations of the runtime, mapped through the edits of a state. Their
// life in a view (setup, dispose, keys, overlay) is in src/components/km-editor/km-editor.plugins.browser.ts.

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

describe('the active plugins of an engine', () => {
  it('are the host plugins, then the type plugins; a second plugin with a name, or one without a name, is refused', () => {
    const errors = quiet();
    const type = { ...markdown, plugins: [{ name: 'shared', commands: [{ id: 'refused', run: [{ op: 'insertText', text: 'x' }] }] }, { name: 'of-type' }] } as typeof markdown;
    const engine = new EditorEngine({ textType: type, plugins: [{ name: 'host' }, { name: 'shared' }, { name: '' } as EditorPlugin, { name: 'host' }] });
    expect(engine.pluginNames).toEqual(['host', 'shared', 'of-type']);
    expect(errors.mock.calls.map(call => String(call[0]))).toEqual([
      'k-meleon: a plugin without a name was refused.',
      'k-meleon: the plugin "host" was refused: an active plugin has that name already.',
      expect.stringContaining('the plugin "shared" was refused'),
    ]);
    // None of a refused plugin applies: not its commands either.
    expect(engine.canExec('refused')).toBe(false);
  });

  it('give their commands and key bindings, which setPlugins() changes and the history outlives; a command of the editor wins', () => {
    const errors = quiet();
    const plugin: EditorPlugin = {
      name: 'arrows',
      commands: [
        { id: 'arrow', run: [{ op: 'insertText', text: '→' }] },
        { id: 'bold', run: [{ op: 'insertText', text: 'not bold' }] },
      ],
      keymap: { 'Mod-.': 'arrow' },
    };
    const engine = new EditorEngine({ textType: markdown, value: 'a', plugins: [plugin] });
    expect(engine.canExec('arrow')).toBe(true);
    expect(engine.exec('arrow')).toBe(true);
    expect(engine.getValue()).toBe('→a');
    expect(errors.mock.calls.some(call => String(call[0]).includes('"bold" of the plugin "arrows" was refused'))).toBe(true);
    engine.setPlugins([]);
    expect(engine.canExec('arrow')).toBe(false);
    expect(engine.getValue()).toBe('→a');
    // The history stays.
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toBe('a');
  });

  it('refuse a plugin whose data the editor cannot use, and keep the others', () => {
    const errors = quiet();
    const good: EditorPlugin = { name: 'good', commands: [{ id: 'good', run: [{ op: 'insertText', text: 'g' }] }] };
    const bad = [
      { name: 'chord', keymap: { 'Ctlr-x': 'bold' } },
      { name: 'binding', keymap: { 'Mod-.': 42 } },
      { name: 'rule', inputRules: [null] },
      { name: 'pattern', inputRules: [{ match: '(', text: 'x' }] },
      { name: 'block', inputRules: [{ match: '^! ', setBlock: 'nothing' }] },
      { name: 'command', commands: [{ id: 'nope' }] },
      { name: 'setup', setup: 'no' },
    ] as unknown as EditorPlugin[];
    const engine = new EditorEngine({ textType: markdown, value: 'a', plugins: [good, ...bad] });
    expect(engine.pluginNames).toEqual(['good']);
    expect(engine.canExec('good')).toBe(true);
    const messages = errors.mock.calls.map(call => String(call[0]));
    for (const { name } of bad)
      expect(
        messages.some(message => message.startsWith(`k-meleon: the plugin "${name}" was refused:`)),
        name,
      ).toBe(true);
    expect(messages.find(message => message.includes('"chord"'))).toContain('Ctlr');
    // Set later, the same: the good plugin stays, the bad one is refused.
    engine.setPlugins([good, bad[0]]);
    expect(engine.pluginNames).toEqual(['good']);
    expect(engine.exec('good')).toBe(true);
    expect(engine.getValue()).toBe('ga');
  });

  it('change with setPlugins() only when the list is another', () => {
    const plugin = { name: 'p', commands: [{ id: 'p', run: [{ op: 'insertText', text: 'p' }] }] } as EditorPlugin;
    const engine = new EditorEngine({ textType: markdown, plugins: [plugin] });
    engine.setPlugins([plugin]);
    expect(engine.pluginNames).toEqual(['p']);
    engine.setPlugins([]);
    expect(engine.pluginNames).toEqual([]);
  });
});

/** A runtime over a state of its own, as an engine without a view has it. */
const runtimeOf = (value: string) => {
  let state: EditorState;
  const runtime: PluginRuntime = new PluginRuntime({
    view: undefined,
    get state() {
      return state;
    },
    editable: true,
    context: () => ({}) as EditorContext,
    applyQuietly: (tr: Transaction) => void (state = state.apply(tr)),
    attributesChanged: () => undefined,
  });
  const schema = schemaOf(markdown);
  state = EditorState.create({ doc: toEngineDocument(schema, readValue(markdown, value)).node, plugins: [runtime.plugin] });
  return {
    runtime,
    get state() {
      return state;
    },
    edit: (change: (tr: Transaction) => Transaction) => void (state = state.apply(change(state.tr))),
    decorations: () => (runtime.plugin.props.decorations?.call(runtime.plugin, state) as { find(): { from: number; to: number; spec: object }[] }).find(),
  };
};

describe('the textblock the changes of a transaction are in (CHANGED_TEXTBLOCK)', () => {
  // Three paragraphs: "June" from 1 to 5, "Marc" from 7 to 11, "Zoe" from 13 to 16.
  const state = () => EditorState.create({ doc: toEngineDocument(schemaOf(markdown), readValue(markdown, 'June\n\nMarc\n\nZoe')).node });
  const of = (change: (tr: Transaction) => Transaction) => changedTextblock([change(state().tr)]);

  it('is its start, for typing, deleting and marking within one', () => {
    expect(of(tr => tr.insertText('x', 3))).toBe(1);
    expect(of(tr => tr.insertText('x', 1))).toBe(1);
    expect(of(tr => tr.delete(8, 10))).toBe(7);
    expect(of(tr => tr.insertText('x', 7, 11).insertText('y', 8))).toBe(7);
    expect(of(tr => tr.addMark(13, 16, schemaOf(markdown).marks.bold.create()))).toBe(13);
    // As it is after the change.
    expect(of(tr => tr.insertText('xx', 13).insertText('yy', 14))).toBe(13);
  });

  it('is none when a change reaches further: another textblock, two of them, or their structure', () => {
    // One transaction that edits a paragraph and removes a later one.
    expect(of(tr => tr.insertText('x', 3).delete(12, 17))).toBeUndefined();
    expect(of(tr => tr.insertText('x', 3).insertText('y', 9))).toBeUndefined();
    // A replacement that removes what follows and leaves one textblock: what it removed was in others.
    expect(of(tr => tr.insertText('x', 3, 15))).toBeUndefined();
    expect(of(tr => tr.delete(3, 9))).toBeUndefined();
    expect(of(tr => tr.split(3))).toBeUndefined();
    expect(of(tr => tr.join(6))).toBeUndefined();
    expect(of(tr => tr.setBlockType(7, 11, schemaOf(markdown).nodes.heading, { level: 1 }))).toBeUndefined();
    expect(of(tr => tr)).toBeUndefined();
  });

  it('takes the transactions that follow one with it (capitals, input rules)', () => {
    const first = state().tr.insertText('x', 3);
    const second = state().apply(first).tr.insertText('X', 3, 4);
    expect(changedTextblock([first, second])).toBe(1);
    const elsewhere = state().apply(first).tr.insertText('y', 9);
    expect(changedTextblock([first, elsewhere])).toBeUndefined();
  });
});

describe('an asynchronous setup', () => {
  it('may answer with any thenable, which gives the disposer the stop runs', async () => {
    const editor = runtimeOf('a');
    const disposed = vi.fn();
    // No native promise: the least `PromiseLike` there is.
    const thenable = { then: (resolve: (dispose: () => void) => unknown) => void resolve(disposed) } as unknown as PromiseLike<() => void>;
    editor.runtime.start([{ plugin: { name: 'a', setup: () => thenable }, host: true }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(disposed).not.toHaveBeenCalled();
    editor.runtime.stop();
    expect(disposed).toHaveBeenCalledOnce();
  });

  it('is a rejection when the then() of its thenable throws: the plugin stops, and the others run', async () => {
    const errors = quiet();
    const editor = runtimeOf('a');
    const thenable = {
      then: () => {
        throw new Error('no');
      },
    } as unknown as PromiseLike<void>;
    let context: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
    editor.runtime.start([
      { plugin: { name: 'broken', setup: own => ((context = own).setDecorations([{ kind: 'inline', from: 1, to: 2 }]), thenable) }, host: true },
      { plugin: { name: 'other' }, host: true },
    ]);
    await vi.waitFor(() => expect(editor.decorations()).toEqual([]));
    expect(errors.mock.calls.map(call => String(call[0]))).toEqual(['k-meleon: the plugin "broken" failed in its setup.']);
    context?.setDecorations([{ kind: 'inline', from: 1, to: 2 }]);
    expect(editor.decorations()).toEqual([]);
    expect(editor.runtime.running).toBe(true);
  });

  it('is an error of the setup when what it answers has a then getter that throws: the plugin stops, and the others run', () => {
    const errors = quiet();
    const editor = runtimeOf('a');
    const answer = Object.defineProperty({}, 'then', {
      get: () => {
        throw new Error('no');
      },
    }) as PromiseLike<void>;
    const other = vi.fn();
    editor.runtime.start([
      { plugin: { name: 'broken', setup: context => (context.setDecorations([{ kind: 'inline', from: 1, to: 2 }]), answer) }, host: true },
      { plugin: { name: 'other', setup: other }, host: true },
    ]);
    expect(errors.mock.calls.map(call => String(call[0]))).toEqual(['k-meleon: the plugin "broken" failed in its setup.']);
    expect(editor.decorations()).toEqual([]);
    expect(other).toHaveBeenCalledOnce();
    expect(editor.runtime.running).toBe(true);
  });
});

describe('the decorations of the plugins', () => {
  it('follow the edits until a plugin replaces them, each plugin its own, and go when the plugins stop', () => {
    const editor = runtimeOf('one two');
    let first: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
    let second: typeof first;
    editor.runtime.start([
      { plugin: { name: 'a', setup: context => void (first = context) }, host: true },
      { plugin: { name: 'b', setup: context => void (second = context) }, host: false },
    ]);
    first?.setDecorations([{ kind: 'inline', from: 5, to: 8, class: 'x' }]);
    second?.setDecorations([{ kind: 'block', at: 2, class: 'y' }]);
    expect(editor.decorations().map(({ from, to }) => [from, to])).toEqual([
      [0, 9],
      [5, 8],
    ]);
    editor.edit(tr => tr.insertText('zero ', 1));
    expect(editor.decorations().map(({ from, to }) => [from, to])).toEqual([
      [0, 14],
      [10, 13],
    ]);
    // Out of the document, or empty: left out.
    first?.setDecorations([
      { kind: 'inline', from: 3, to: 3 },
      { kind: 'inline', from: 1, to: 500 },
      { kind: 'widget', at: -1, render: () => document.createElement('i') },
    ]);
    expect(editor.decorations().map(({ from, to }) => [from, to])).toEqual([[0, 14]]);
    editor.runtime.stop();
    expect(editor.decorations()).toEqual([]);
    // A stopped plugin decorates nothing.
    second?.setDecorations([{ kind: 'block', at: 2 }]);
    expect(editor.decorations()).toEqual([]);
  });

  it('go on the block after a position between blocks, in a list too', () => {
    const editor = runtimeOf('- one\n- two');
    let context: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
    editor.runtime.start([{ plugin: { name: 'a', setup: own => void (context = own) }, host: true }]);
    const doc = editor.state.doc;
    const list = doc.firstChild as NonNullable<typeof doc.firstChild>;
    const second = 1 + (list.firstChild as NonNullable<typeof list.firstChild>).nodeSize;
    context?.setDecorations([{ kind: 'block', at: second, class: 'x' }]);
    const [found] = editor.decorations();
    expect([found.from, found.to]).toEqual([second, second + (list.lastChild as NonNullable<typeof list.lastChild>).nodeSize]);
    // Inside a paragraph of the item: the paragraph.
    context?.setDecorations([{ kind: 'block', at: 3, class: 'x' }]);
    expect(editor.decorations().map(({ from, to }) => [from, to])).toEqual([[2, 7]]);
  });

  it('cost little to map through typing, in a large document', () => {
    const time = (decorated: boolean) => {
      const editor = runtimeOf(markdownDocument(300));
      let context: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
      editor.runtime.start([{ plugin: { name: 'a', setup: own => void (context = own) }, host: true }]);
      const size = editor.state.doc.content.size;
      if (decorated)
        context?.setDecorations(
          Array.from({ length: 200 }, (_, index) => ({ kind: 'inline' as const, from: 1 + index * 900, to: 3 + index * 900, class: 'x' })).filter(d => d.to < size),
        );
      const start = performance.now();
      for (let i = 0; i < 300; i++) editor.edit(tr => tr.insertText('x', 1 + ((i * 7919) % (size - 10))));
      return performance.now() - start;
    };
    const best = (decorated: boolean) => Math.min(time(decorated), time(decorated), time(decorated));
    const plain = best(false);
    const decorated = best(true);
    expect(decorated, `${plain.toFixed(0)} ms without decorations, ${decorated.toFixed(0)} ms with 200`).toBeLessThan(Math.max(plain, 25) * 4);
  });
});

describe('the setups and listeners of the plugins', () => {
  it('report an async setup that rejects, and stop its plugin', async () => {
    const errors = quiet();
    const editor = runtimeOf('one');
    let context: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
    const setup = async (own: NonNullable<typeof context>) => {
      context = own;
      own.setDecorations([{ kind: 'inline', from: 1, to: 3 }]);
      await Promise.resolve();
      throw new Error('boom');
    };
    editor.runtime.start([{ plugin: { name: 'async', setup: setup as unknown as EditorPlugin['setup'] }, host: true }]);
    expect(editor.decorations()).toHaveLength(1);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith('k-meleon: the plugin "async" failed in its setup.', expect.objectContaining({ message: 'boom' })));
    expect(editor.decorations()).toEqual([]);
    expect(context?.apply([])).toBe(false);
  });

  it('run the disposer an async setup resolves with, also when the plugin stopped before', async () => {
    const disposed: string[] = [];
    const editor = runtimeOf('one');
    const plugin = (name: string): EditorPlugin => ({ name, setup: (async () => () => void disposed.push(name)) as unknown as EditorPlugin['setup'] });
    editor.runtime.start([{ plugin: plugin('early'), host: true }]);
    // Stopped before the promise settles: its disposer runs when it comes.
    editor.runtime.stop();
    await vi.waitFor(() => expect(disposed).toEqual(['early']));
    editor.runtime.start([{ plugin: plugin('late'), host: true }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(disposed).toEqual(['early']);
    editor.runtime.stop();
    expect(disposed).toEqual(['early', 'late']);
  });

  it('stop a plugin whose listeners edit at every update, and the others hear on', () => {
    const errors = quiet();
    const editor = runtimeOf('one');
    let heard = 0;
    const update = { docChanged: true, selectionChanged: false, origin: 'user' as const };
    editor.runtime.start([
      // Each update it hears makes another one, as an apply() would.
      { plugin: { name: 'loop', setup: context => void context.onUpdate(() => editor.runtime.notify(update)) }, host: true },
      { plugin: { name: 'quiet', setup: context => void context.onUpdate(() => void heard++) }, host: true },
    ]);
    editor.runtime.notify(update);
    expect(errors.mock.calls.some(call => String(call[0]) === 'k-meleon: the plugin "loop" failed in a listener of onUpdate().')).toBe(true);
    expect(heard).toBeGreaterThan(60);
    expect(heard).toBeLessThan(70);
    heard = 0;
    editor.runtime.notify(update);
    expect(heard).toBe(1);
  });

  it('a widget that renders no element is an empty one, reported', () => {
    const errors = quiet();
    const editor = runtimeOf('one');
    let context: Parameters<NonNullable<EditorPlugin['setup']>>[0] | undefined;
    editor.runtime.start([{ plugin: { name: 'w', setup: own => void (context = own) }, host: true }]);
    context?.setDecorations([{ kind: 'widget', at: 1, render: () => 'oops' as unknown as HTMLElement }]);
    const [widget] = editor.decorations() as unknown as { type: { toDOM: (view: unknown) => Node } }[];
    const dom = widget.type.toDOM({ dom: { ownerDocument: document } });
    expect(dom.nodeName).toBe('SPAN');
    expect(errors).toHaveBeenCalledWith('k-meleon: the plugin "w" failed in the render of a widget.', expect.any(TypeError));
  });
});
