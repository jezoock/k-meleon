import { describe, expect, it, vi } from 'vitest';
import { EditorState } from 'prosemirror-state';
import type { Transaction } from 'prosemirror-state';
import type { EditorContext, EditorPlugin } from '../core';
import { readValue } from '../core/format';
import { markdown } from '../types/markdown';
import { markdownDocument } from '../../test/helpers/corpora';
import { toEngineDocument } from './document';
import { EditorEngine, schemaOf } from './editor';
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
