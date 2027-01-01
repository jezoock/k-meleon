import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { Dispose, EditorPlugin, EditorUpdate, PluginContext, TextType } from '../../core';
import { registerTextType } from '../../default-registry';
import { clipboardEvent, mount, nextFrame } from '../../../test/helpers/browser';
import { mountBuilder, p, settle } from '../../../test/helpers/block-builder';
import { createAutocomplete } from '../../autocomplete';
import { markdown } from '../../types/markdown';

// The plugins of the editor in a browser (KM-40, docs/guides/plugins.md): `plugins` on <km-editor>, the life of a plugin (connect,
// type, `plugins`, source view), its context (updates, decorations, keys, coordinates, the overlay layer), isolation, and the
// linked entities an autocompletion inserts: typed, deleted, undone, copied and pasted.

type Editor = HTMLKmEditorElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

const editorOf = async (type = 'markdown', value = '', attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="${type}" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${type}`)).toBe(true));
  if (value) await editor.setValue(value);
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

/** A plugin that records its life: its setups (with their contexts) and disposals. */
const recorder = (name = 'recorder', more?: (context: PluginContext) => Dispose | void) => {
  const log: string[] = [];
  const contexts: PluginContext[] = [];
  const plugin: EditorPlugin = {
    name,
    setup(context) {
      log.push(`setup ${context.textType} ${context.mode}`);
      contexts.push(context);
      const extra = more?.(context);
      return () => {
        log.push('dispose');
        if (typeof extra === 'function') extra();
      };
    },
  };
  return { plugin, log, contexts };
};

/** Spies on console.error, for the tests that make a plugin fail: the messages, kept quiet. */
const consoleErrors = () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(() => spy.mockRestore());
  return () => spy.mock.calls.map(call => String(call[0]));
};

describe('plugins: their life', () => {
  it('start when they are set, stop when the editor leaves the page, and start again when it is back', async () => {
    const editor = await editorOf();
    const { plugin, log, contexts } = recorder();
    editor.plugins = [plugin];
    expect(log).toEqual(['setup markdown rich']);
    expect(contexts[0].host).toBe(editor);
    const parent = editor.parentElement as HTMLElement;
    editor.remove();
    expect(log).toEqual(['setup markdown rich', 'dispose']);
    parent.appendChild(editor);
    await nextFrame();
    expect(log).toEqual(['setup markdown rich', 'dispose', 'setup markdown rich']);
  });

  it('given before the editor is in the page, start once it shows', async () => {
    const { plugin, log } = recorder();
    const editor = document.createElement('km-editor');
    editor.plugins = [plugin];
    document.body.appendChild(editor);
    await customElements.whenDefined('km-editor');
    await editor.componentOnReady();
    await nextFrame();
    expect(log).toEqual(['setup plain rich']);
  });

  it('start again with a type change, and the plugins of a type run while the type is active', async () => {
    const typed = recorder('of-the-type');
    const name = 'with-plugin';
    registerTextType({ ...markdown, name, plugins: [typed.plugin] } as TextType);
    const host = recorder('of-the-host');
    const editor = await editorOf('plain');
    editor.plugins = [host.plugin];
    editor.type = name;
    await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${name}`)).toBe(true));
    expect(host.log).toEqual(['setup plain rich', 'dispose', `setup ${name} rich`]);
    expect(typed.log).toEqual([`setup ${name} rich`]);
    editor.type = 'markdown';
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
    expect(typed.log).toEqual([`setup ${name} rich`, 'dispose']);
    expect(host.log.at(-1)).toBe('setup markdown rich');
  });

  it('start again when `plugins` changes, not when it holds the same plugins', async () => {
    const editor = await editorOf();
    const one = recorder('one');
    const two = recorder('two');
    editor.plugins = [one.plugin];
    editor.plugins = [one.plugin];
    expect(one.log).toEqual(['setup markdown rich']);
    editor.plugins = [one.plugin, two.plugin];
    expect(one.log).toEqual(['setup markdown rich', 'dispose', 'setup markdown rich']);
    expect(two.log).toEqual(['setup markdown rich']);
    editor.plugins = [];
    expect(one.log.at(-1)).toBe('dispose');
    expect(two.log.at(-1)).toBe('dispose');
  });

  it('stop while the source view is shown, and start again with the rich view', async () => {
    const editor = await editorOf('markdown', 'text');
    const { plugin, log } = recorder();
    editor.plugins = [plugin];
    editor.mode = 'source';
    await nextFrame();
    expect(log).toEqual(['setup markdown rich', 'dispose']);
    editor.mode = 'rich';
    await nextFrame();
    expect(log).toEqual(['setup markdown rich', 'dispose', 'setup markdown rich']);
  });

  it('leave nothing behind, even when the disposer forgets: no listener, key handler, decoration or element', async () => {
    const editor = await editorOf('markdown', 'one two');
    const heard: EditorUpdate[] = [];
    const keys: string[] = [];
    const element = document.createElement('div');
    element.className = 'left-behind';
    const plugin: EditorPlugin = {
      name: 'forgetful',
      setup(context) {
        context.onUpdate(update => heard.push(update));
        context.onKey('x', () => (keys.push('x'), true));
        context.setDecorations([
          { kind: 'inline', from: 1, to: 4, class: 'forgotten-inline' },
          { kind: 'block', at: 1, class: 'forgotten-block' },
          { kind: 'widget', at: 4, render: () => Object.assign(document.createElement('span'), { className: 'forgotten-widget' }) },
        ]);
        context.mount(element);
      },
    };
    editor.plugins = [plugin];
    await nextFrame();
    expect(editor.querySelectorAll('.forgotten-inline, .forgotten-block, .forgotten-widget').length).toBe(3);
    expect(element.isConnected).toBe(true);
    editor.plugins = [];
    await nextFrame();
    expect(editor.querySelectorAll('.forgotten-inline, .forgotten-block, .forgotten-widget, .km-editor__overlay').length).toBe(0);
    expect(element.isConnected).toBe(false);
    await userEvent.keyboard('x');
    expect(keys).toEqual([]);
    expect(heard).toEqual([]);
    expect(editor.value).toBe('one twox');
  });
});

describe('plugins: their context', () => {
  it('hear each update once, with what changed and who changed it', async () => {
    const editor = await editorOf('markdown', 'ab');
    const heard: EditorUpdate[] = [];
    editor.plugins = [{ name: 'listener', setup: context => context.onUpdate(update => heard.push(update)) }];
    await userEvent.keyboard('cd');
    expect(heard).toEqual([
      { docChanged: true, selectionChanged: true, origin: 'user' },
      { docChanged: true, selectionChanged: true, origin: 'user' },
    ]);
    heard.length = 0;
    await userEvent.keyboard('{ArrowLeft}');
    expect(heard).toEqual([{ docChanged: false, selectionChanged: true, origin: 'user' }]);
    heard.length = 0;
    editor.value = 'other';
    expect(heard).toEqual([{ docChanged: true, selectionChanged: true, origin: 'api' }]);
  });

  it('run key handlers before the key bindings: the host plugins first, the latest first, and pass a key a handler does not take', async () => {
    const order: string[] = [];
    const name = 'keyed';
    registerTextType({
      ...markdown,
      name,
      plugins: [{ name: 'type-plugin', setup: context => context.onKey('Mod-b', () => (order.push('type'), false)) }],
    } as TextType);
    const editor = await editorOf(name, 'word');
    editor.plugins = [
      {
        name: 'host-plugin',
        setup(context) {
          context.onKey('Mod-b', () => (order.push('host first'), false));
          context.onKey('Mod-b', () => (order.push('host latest'), false));
        },
      },
    ];
    await editor.exec('select-all');
    await userEvent.keyboard('{Control>}b{/Control}');
    expect(order).toEqual(['host latest', 'host first', 'type']);
    // No handler took it: the binding of the type did.
    expect(editor.value).toBe('**word**');
    editor.plugins = [{ name: 'taker', setup: context => context.onKey('Mod-b', () => true) }];
    await userEvent.keyboard('{Control>}b{/Control}');
    expect(editor.value).toBe('**word**');
  });

  it('run no key handler while the editor is read-only or disabled', async () => {
    const editor = await editorOf('markdown', 'text');
    const keys: string[] = [];
    editor.plugins = [{ name: 'keys', setup: context => context.onKey('ArrowLeft', () => (keys.push(String(context.readOnly)), true)) }];
    await userEvent.keyboard('{ArrowLeft}');
    editor.readonly = true;
    await nextFrame();
    await editor.setFocus();
    await userEvent.keyboard('{ArrowLeft}');
    editor.readonly = false;
    editor.disabled = true;
    await nextFrame();
    content(editor).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect(keys).toEqual(['false']);
  });

  it('keep decorations through the edits until they are replaced', async () => {
    const editor = await editorOf('markdown', 'one two');
    let context: PluginContext | undefined;
    editor.plugins = [{ name: 'decorator', setup: own => void (context = own) }];
    context?.setDecorations([{ kind: 'inline', from: 5, to: 8, class: 'found', attrs: { 'data-x': '1' } }]);
    await nextFrame();
    expect(editor.querySelector('.found')?.textContent).toBe('two');
    expect(editor.querySelector('.found')?.getAttribute('data-x')).toBe('1');
    // Typing before it moves it.
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('zero ');
    expect(editor.querySelector('.found')?.textContent).toBe('two');
    context?.setDecorations([
      { kind: 'block', at: 3, class: 'whole' },
      { kind: 'widget', at: 1, side: -1, render: () => Object.assign(document.createElement('b'), { className: 'pin' }) },
    ]);
    await nextFrame();
    expect(editor.querySelector('.found')).toBeNull();
    expect(editor.querySelector('p.whole')?.textContent).toBe('zero one two');
    expect(editor.querySelector('.pin')).not.toBeNull();
    // A widget is no content.
    expect(editor.value).toBe('zero one two');
    context?.setDecorations([]);
    await nextFrame();
    expect(editor.querySelector('.whole, .pin')).toBeNull();
  });

  it('leave nodeName out of the attributes of a decoration, and say so: nothing is wrapped (ADR 0012)', async () => {
    const errors = consoleErrors();
    const editor = await editorOf('markdown', 'one two');
    let context: PluginContext | undefined;
    editor.plugins = [{ name: 'marker', setup: own => void (context = own) }];
    context?.setDecorations([
      { kind: 'inline', from: 5, to: 8, class: 'found', attrs: { 'nodeName': 'mark', 'data-x': '1' } },
      { kind: 'block', at: 1, class: 'whole', attrs: { nodeName: 'section' } },
    ]);
    await nextFrame();
    expect(content(editor).querySelector('mark, section, [nodename]')).toBeNull();
    // The rest of the decorations applies.
    expect(editor.querySelector('.found')?.textContent).toBe('two');
    expect(editor.querySelector('.found')?.getAttribute('data-x')).toBe('1');
    expect(content(editor).querySelector('p.whole')?.textContent).toBe('one two');
    // Once for the call, with the name of the plugin.
    expect(errors()).toEqual(['k-meleon: the plugin "marker" failed in setDecorations().']);
  });

  it('leave an attribute name the DOM does not take out of a decoration, and say so: the rest applies (ADR 0013)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => errors.mockRestore());
    const editor = await editorOf('markdown', 'one two');
    let context: PluginContext | undefined;
    editor.plugins = [{ name: 'marker', setup: own => void (context = own) }];
    // Names the browsers do not all agree on since the DOM standard widened them: this browser's own answer holds.
    const doubtful = ['1a', '@click', 'a<b', '-x', ':y'];
    const refused = doubtful.filter(name => {
      try {
        document.createElement('span').setAttribute(name, '');
        return false;
      } catch {
        return true;
      }
    });
    const bad = { 'a b': 'x', '': 'x', 'a=b': 'x', 'a>b': 'x' };
    const more = Object.fromEntries(doubtful.map(name => [name, 'y']));
    const decorate = () =>
      context?.setDecorations([
        { kind: 'inline', from: 5, to: 8, class: 'found', attrs: { ...bad, ...more, 'data-x': '1' } },
        { kind: 'block', at: 1, class: 'whole', attrs: { 'a b': 'x', 'data-y': '2' } },
      ]);
    decorate();
    await nextFrame();
    const found = editor.querySelector('.found');
    expect(found?.textContent).toBe('two');
    expect(found?.getAttribute('data-x')).toBe('1');
    for (const name of doubtful) expect(found?.hasAttribute(name), name).toBe(!refused.includes(name));
    expect(content(editor).querySelector('p.whole')?.getAttribute('data-y')).toBe('2');
    // Once for the call, with the name of the plugin and of each attribute left out.
    const messages = () => errors.mock.calls.map(call => `${call[0]} ${(call[1] as Error).message}`);
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain('k-meleon: the plugin "marker" failed in setDecorations().');
    for (const name of ['a b', '', 'a=b', 'a>b', ...refused]) expect(messages()[0]).toContain(JSON.stringify(name));
    // The answers kept from the first call are the same ones.
    decorate();
    expect(messages()).toHaveLength(2);
    expect(messages()[1]).toBe(messages()[0]);
  });

  it('give the rectangle of a position, and show elements in an overlay layer that nothing around the editor clips', async () => {
    await mount('<div style="overflow: hidden; height: 60px; transform: translateZ(0)"><km-editor type="markdown"></km-editor></div>');
    const editor = document.querySelector('km-editor') as Editor;
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
    await editor.setValue('line');
    let context: PluginContext | undefined;
    const box = Object.assign(document.createElement('div'), { className: 'floating', textContent: 'list' });
    let unmount: Dispose = () => undefined;
    editor.plugins = [{ name: 'floater', setup: own => void ((context = own), (unmount = own.mount(box))) }];
    const rect = context?.coordsAt(1) as DOMRect;
    const surface = content(editor).getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(surface.left);
    expect(rect.bottom).toBeGreaterThan(rect.top);
    expect(context?.coordsAt(-5)).toEqual(context?.coordsAt(0));
    // Far below the box that hides overflow, and still the element at its place.
    Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.bottom + 200}px`, width: '50px', height: '20px' });
    await nextFrame();
    const overlay = editor.querySelector('.km-editor__overlay') as HTMLElement;
    expect(box.parentElement).toBe(overlay);
    if (typeof overlay.showPopover === 'function') expect(overlay.matches(':popover-open')).toBe(true);
    expect(document.elementFromPoint(rect.left + 10, rect.bottom + 210)).toBe(box);
    // The layer takes no pointer: the content under it can be clicked.
    expect(getComputedStyle(overlay).pointerEvents).toBe('none');
    unmount();
    expect(box.isConnected).toBe(false);
  });

  it('edit as the user: an undo step of the editor', async () => {
    const editor = await editorOf('markdown', 'a');
    editor.plugins = [{ name: 'inserter', setup: context => context.onKey('Mod-.', () => context.apply([{ op: 'insertText', text: '!' }])) }];
    const inputs: string[] = [];
    editor.addEventListener('kmInput', event => inputs.push(event.detail.value));
    await userEvent.keyboard('{Control>}.{/Control}');
    expect(editor.value).toBe('a!');
    expect(inputs).toEqual(['a!']);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('a');
  });

  it('edit into the history of the block builder, where it keeps the history', async () => {
    const builder = await mountBuilder(p('abc'));
    const editor = builder.querySelector('km-editor') as Editor;
    expect(editor.getAttribute('data-km-history')).toBe('host');
    editor.plugins = [{ name: 'inserter', setup: context => context.onKey('Mod-.', () => context.apply([{ op: 'insertText', text: '!' }])) }];
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{Control>}.{/Control}');
    await settle(builder);
    expect(builder.value).toContain('abc!');
    await userEvent.keyboard('{Control>}z{/Control}');
    await settle(builder);
    expect(builder.value).not.toContain('abc!');
    expect(builder.value).toContain('abc');
  });
});

describe('plugins: isolation and names', () => {
  it('report a plugin that throws, and go on: the editor and the other plugins work', async () => {
    const errors = consoleErrors();
    const editor = await editorOf('markdown', 'a');
    const good = recorder('good', context => context.onKey('Mod-.', () => context.apply([{ op: 'insertText', text: '!' }])));
    const failingSetup: EditorPlugin = {
      name: 'failing-setup',
      setup(context) {
        context.mount(Object.assign(document.createElement('div'), { className: 'half-done' }));
        throw new Error('setup');
      },
    };
    const failingLater: EditorPlugin = {
      name: 'failing-later',
      setup(context) {
        context.onUpdate(() => {
          throw new Error('listener');
        });
        context.onUpdate(async () => Promise.reject(new Error('async listener')));
        context.onKey('Mod-.', () => {
          throw new Error('key');
        });
        context.setDecorations([
          {
            kind: 'widget',
            at: 1,
            render: () => {
              throw new Error('widget');
            },
          },
        ]);
      },
    };
    // The handler of `failing-later` is added after the one of `good`: it runs first.
    editor.plugins = [failingSetup, good.plugin, failingLater];
    expect(editor.querySelector('.half-done')).toBeNull();
    await userEvent.keyboard('{Control>}.{/Control}b');
    await nextFrame();
    expect(editor.value).toBe('a!b');
    expect(good.log).toEqual(['setup markdown rich']);
    const messages = errors();
    for (const where of ['its setup', 'a listener of onUpdate()', 'a key handler of onKey()', 'the render of a widget'])
      expect(
        messages.some(message => message.includes(where)),
        where,
      ).toBe(true);
    await vi.waitFor(() => expect(errors().filter(message => message.includes('failing-later') && message.includes('onUpdate')).length).toBeGreaterThanOrEqual(2));
  });

  it('refuse a plugin with the name of one before it', async () => {
    const errors = consoleErrors();
    const editor = await editorOf();
    const first = recorder('same');
    const second = recorder('same');
    editor.plugins = [first.plugin, second.plugin];
    expect(first.log).toEqual(['setup markdown rich']);
    expect(second.log).toEqual([]);
    expect(errors().some(message => message.includes('"same" was refused'))).toBe(true);
  });
});

describe('linked entities in the editor', () => {
  const users = {
    search: (query: string) =>
      [
        { id: '42', label: 'Léa' },
        { id: '7', label: 'Léon' },
      ].filter(user => user.label.toLowerCase().startsWith(query.toLowerCase())),
  };

  it('are inserted by the autocompletion: @lé shows the list, Enter inserts an entity (src/autocomplete/autocomplete.browser.ts)', async () => {
    const editor = await editorOf('markdown', 'Hi');
    editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: users }] })];
    await userEvent.keyboard(' @lé');
    const list = editor.querySelector<HTMLDsSuggestionsElement>('.km-editor__overlay ds-suggestions') as HTMLDsSuggestionsElement;
    const labels = () => Array.from(list.querySelectorAll('.ds-suggestions__label')).map(label => label.textContent);
    await vi.waitFor(() => expect(labels()).toEqual(['Léa', 'Léon']));
    expect(editor.querySelector('.km-autocomplete-query')?.textContent).toBe('@lé');
    await userEvent.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    // The space after it is in the document; Markdown does not write the spaces that end a paragraph.
    expect(editor.value).toBe('Hi [@Léa](km:user/42)');
    expect(content(editor).textContent).toBe('Hi @Léa ');
    expect(list.open).toBe(false);
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    expect(editor.querySelector('.km-entity')?.outerHTML).toBe('<span class="km-entity" data-km-entity="user" data-id="42" contenteditable="false">@Léa</span>');
    expect(await editor.getEntities()).toEqual([{ kind: 'user', id: '42', label: '@Léa' }]);
    // Escape closes the list; Enter is then a new paragraph.
    await userEvent.keyboard('@l');
    await vi.waitFor(() => expect(list.open).toBe(true));
    await userEvent.keyboard('{Escape}{Enter}x');
    expect(editor.value).toBe('Hi [@Léa](km:user/42) @l\n\nx');
  });

  it('is deleted whole, and undone', async () => {
    const editor = await editorOf('markdown', 'a [@Léa](km:user/42)');
    await userEvent.keyboard('{Backspace}');
    expect(content(editor).textContent).toBe('a ');
    expect(editor.value).toBe('a');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('a [@Léa](km:user/42)');
    // An arrow selects it whole, the next one goes past it; typed text replaces it.
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{ArrowLeft}');
    expect(editor.querySelector('.km-entity.ProseMirror-selectednode')).not.toBeNull();
    await userEvent.keyboard('{ArrowLeft}x');
    expect(editor.value).toBe('a x[@Léa](km:user/42)');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{ArrowLeft}y');
    expect(editor.value).toBe('a xy');
    // Typed in quick succession: one step with the "x".
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('a [@Léa](km:user/42)');
  });

  it('is copied and pasted whole between editors, and from HTML only as the exact span', async () => {
    const from = await editorOf('markdown', 'see [@Léa](km:user/42)');
    await from.exec('select-all');
    const data = new DataTransfer();
    content(from).dispatchEvent(clipboardEvent('copy', data));
    expect(data.getData('text/html')).toContain('<span data-km-entity="user" data-id="42">@Léa</span>');
    const to = document.createElement('km-editor');
    to.type = 'html';
    document.body.appendChild(to);
    await vi.waitFor(() => expect(to.classList.contains('km-editor--html')).toBe(true));
    await to.setFocus();
    content(to).dispatchEvent(clipboardEvent('paste', data));
    expect(to.value).toBe('<p>see <span data-km-entity="user" data-id="42">@Léa</span></p>');
    await to.setValue('');
    const outside = new DataTransfer();
    outside.setData(
      'text/html',
      '<p><span data-km-entity="User" data-id="1">@A</span> <span data-id="2">@B</span> <span data-km-entity="tag" data-id="x" style="color:red" onclick="alert(1)">#c</span></p>',
    );
    content(to).dispatchEvent(clipboardEvent('paste', outside));
    expect(to.value).toBe('<p>@A @B <span data-km-entity="tag" data-id="x">#c</span></p>');
  });

  it('becomes its label in a type without entities', async () => {
    const editor = await editorOf('markdown', 'hi [@Léa](km:user/42)');
    const report = await editor.convertTo('plain');
    expect(report.losses).toEqual([{ kind: 'atom', name: 'entity', count: 1, fallback: 'text' }]);
    expect(editor.value).toBe('hi @Léa');
    expect(await editor.getEntities()).toEqual([]);
  });
});

/** A plugin that shows a list in the overlay layer once something is typed, as an autocompletion does. */
const lister = () => {
  const list = Object.assign(document.createElement('ul'), { className: 'listed', textContent: 'suggestion', hidden: true });
  Object.assign(list.style, { margin: '0', padding: '8px', width: '160px', height: '60px', background: 'red' });
  const plugin: EditorPlugin = {
    name: 'lister',
    setup(context) {
      context.mount(list);
      context.onUpdate(update => {
        if (!update.docChanged) return;
        const { left, bottom } = context.coordsAt(context.selection.head);
        Object.assign(list.style, { left: `${left}px`, top: `${bottom}px` });
        list.hidden = false;
      });
    },
  };
  // Whether the list is what the pointer would hit at its middle: painted over everything.
  const onTop = () => {
    const rect = list.getBoundingClientRect();
    return !list.hidden && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === list;
  };
  return { plugin, list, onTop };
};

describe('plugins: the overlay layer over what the page opens later', () => {
  it('stays over a modal dialog opened after it, and opened again', async () => {
    await mount('<dialog><km-editor type="markdown"></km-editor></dialog>');
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    const editor = dialog.querySelector('km-editor') as Editor;
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
    const { plugin, onTop } = lister();
    editor.plugins = [plugin];
    dialog.showModal();
    await editor.setFocus();
    await userEvent.keyboard('hi @');
    await nextFrame();
    await vi.waitFor(() => expect(onTop()).toBe(true));
    dialog.close();
    dialog.showModal();
    await editor.setFocus({ at: 'end' });
    await nextFrame();
    await vi.waitFor(() => expect(onTop()).toBe(true));
    dialog.close();
  });

  it('stays over a popover of the page opened after it', async () => {
    await mount('<div popover="auto" style="padding: 40px"><km-editor type="markdown"></km-editor></div>');
    const panel = document.querySelector('[popover]') as HTMLElement;
    if (typeof panel.showPopover !== 'function') return;
    const editor = panel.querySelector('km-editor') as Editor;
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
    const { plugin, onTop } = lister();
    editor.plugins = [plugin];
    panel.showPopover();
    await editor.setFocus();
    await userEvent.keyboard('hi @');
    await nextFrame();
    await vi.waitFor(() => expect(onTop()).toBe(true));
    // The panel stays open: showing the layer is no light dismiss.
    expect(panel.matches(':popover-open')).toBe(true);
    panel.hidePopover();
  });
});

describe('plugins: review fixes', () => {
  it('keep their decorations through a value from code that is the same, and hear of one that is not', async () => {
    const editor = await editorOf('markdown', 'find me');
    const updates: EditorUpdate[] = [];
    editor.plugins = [
      {
        name: 'finder',
        setup(context) {
          context.setDecorations([{ kind: 'inline', from: 1, to: 5, class: 'hit' }]);
          context.onUpdate(update => updates.push(update));
        },
      },
    ];
    expect(editor.querySelectorAll('.hit')).toHaveLength(1);
    await editor.setValue('find me');
    await editor.setDocument(await editor.getDocument());
    expect(editor.querySelectorAll('.hit')).toHaveLength(1);
    expect(updates.filter(update => update.docChanged)).toEqual([]);
    await editor.setValue('other');
    expect(updates.filter(update => update.docChanged)).toEqual([expect.objectContaining({ docChanged: true, origin: 'api' })]);
  });

  it('refuse a plugin with data the editor cannot use, before and after it connects, and keep the others running', async () => {
    const errors = consoleErrors();
    const bad = { name: 'bad', keymap: { 'Ctlr-x': 'bold' } } as EditorPlugin;
    const early = document.createElement('km-editor');
    early.type = 'markdown';
    early.value = 'kept';
    early.plugins = [bad];
    document.body.appendChild(early);
    await vi.waitFor(() => expect(content(early)?.textContent).toBe('kept'));
    const editor = await editorOf('markdown', 'a');
    const good = recorder('good');
    editor.plugins = [good.plugin];
    editor.plugins = [good.plugin, bad];
    editor.plugins = [good.plugin, { name: 'rules', inputRules: [null] } as unknown as EditorPlugin];
    expect(good.log).toEqual(['setup markdown rich']);
    expect(errors().filter(message => message.startsWith('k-meleon: the plugin "bad" was refused:'))).toHaveLength(2);
    expect(errors().some(message => message.startsWith('k-meleon: the plugin "rules" was refused:'))).toBe(true);
  });

  it('follow a setup that sets plugins once the setups are done', async () => {
    const editor = await editorOf('markdown', 'a');
    const log: string[] = [];
    const named = (name: string, more?: () => void): EditorPlugin => ({
      name,
      setup() {
        log.push(`setup ${name}`);
        more?.();
        return () => void log.push(`dispose ${name}`);
      },
    });
    const inner = named('inner');
    editor.plugins = [named('outer', () => (editor.plugins = [inner])), named('other')];
    expect(log).toEqual(['setup outer', 'setup other', 'dispose other', 'dispose outer', 'setup inner']);
    editor.plugins = [];
    expect(log.at(-1)).toBe('dispose inner');
  });

  it('emit kmInput for what a setup applies when the rich view shows again', async () => {
    const editor = await editorOf('markdown', 'y');
    editor.mode = 'source';
    await vi.waitFor(() => expect(editor.mode).toBe('source'));
    editor.plugins = [{ name: 'signer', setup: context => void context.apply([{ op: 'replace', from: 1, to: 1, content: [{ type: 'text', text: 'Z' }] }]) }];
    const inputs: string[] = [];
    editor.addEventListener('kmInput', event => inputs.push(event.detail.value));
    editor.mode = 'rich';
    await vi.waitFor(() => expect(inputs).toEqual(['Zy']));
    expect(editor.value).toBe('Zy');
  });

  it('keep Enter for a host plugin that binds it, in an editor of the block builder', async () => {
    const builder = await mountBuilder(p('abcd'));
    const editor = builder.querySelector('km-editor') as Editor;
    editor.plugins = [{ name: 'enter', commands: [{ id: 'bang', run: [{ op: 'insertText', text: '!' }] }], keymap: { Enter: 'bang' } }];
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{Enter}');
    await settle(builder);
    expect(builder.querySelectorAll('km-editor')).toHaveLength(1);
    expect(builder.value).toContain('ab!cd');
    // At the end too: no new block.
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(builder.querySelectorAll('km-editor')).toHaveLength(1);
    expect(builder.value).toContain('ab!cd!');
  });

  it('read an entity pasted with a label a formatter wrapped', async () => {
    const editor = await editorOf('markdown', '');
    const data = new DataTransfer();
    data.setData('text/html', '<p>\n  <span data-km-entity="user" data-id="42">\n    @Léa\n  </span>\n</p>');
    content(editor).dispatchEvent(clipboardEvent('paste', data));
    expect(editor.value).toBe('[@Léa](km:user/42)');
  });
});
