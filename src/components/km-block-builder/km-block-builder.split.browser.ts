import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { callout, calloutLabelsFr } from '../../../examples/blocks/callout';
import { clipboardEvent } from '../../../test/helpers/browser';
import { contentOf, focused, item, itemsOf, mountBuilder, p, rootList, select, settle, status, toolbarButton } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { registerBlockType } from '../../core/blocks';
import { fr } from '../../labels/fr';

// <km-block-builder> with the base block types: Enter in the middle of a text splits its block, Shift-Enter and pasted lines in
// a heading, Backspace in a container of the page, and the labels of the values in the settings.

beforeAll(() => {
  registerBlockType(callout);
  // A container of a host, without attributes: it says nothing that could be lost.
  registerBlockType({ name: 'acme/aside', label: 'Aside', container: { types: ['paragraph'], min: 1 } });
});

const block = (name: string, content: string, attrs = '') => `<!-- km:${name}${attrs && ` ${attrs}`} -->\n${content}\n<!-- /km:${name} -->`;
const markdown = (value: string, type = 'paragraph') => block(type, value, '{"textType":"markdown"}');

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const inner = (element: Element) => itemsOf(element.querySelector(':scope > .km-block-builder__body ds-sortable'));
const blocks = (builder: Builder) => itemsOf(rootList(builder));
const values = (builder: Builder) => blocks(builder).map(element => editorOf(element)?.value ?? element.dataset.type);
const typesOf = (builder: Builder) => blocks(builder).map(element => element.dataset.type);
const typed = async (builder: Builder, keys: string) => {
  await userEvent.keyboard(keys);
  await settle(builder);
};
/** The caret at the start of the editor of a block, then `offset` characters further. */
const put = async (builder: Builder, element: Element, offset: number | 'end' = 0) => {
  await editorOf(element).setFocus({ at: offset === 'end' ? 'end' : 'start' });
  await settle(builder);
  if (offset !== 'end' && offset) await typed(builder, '{ArrowRight}'.repeat(offset));
};
const undo = async (builder: Builder) => typed(builder, '{Control>}z{/Control}');
const redo = async (builder: Builder) => typed(builder, '{Control>}{Shift>}z{/Shift}{/Control}');

describe('Enter in the middle of a text', () => {
  it('splits a paragraph in two, the caret at the start of the second; undo gives the one block back, with the caret', async () => {
    const builder = await mountBuilder(`${p('OneTwo')}\n${p('Next')}`);
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Enter}');
    expect(values(builder)).toEqual(['One', 'Two', 'Next']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(status(builder)).toBe('Paragraph: OneTwo split in two.');
    await undo(builder);
    expect(values(builder)).toEqual(['OneTwo', 'Next']);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await typed(builder, '|');
    expect(values(builder)[0]).toBe('One|Two');
    await undo(builder);
    await redo(builder);
    expect(values(builder)).toEqual(['One|Two', 'Next']);
    await undo(builder);
    await redo(builder);
    await redo(builder);
    await undo(builder);
    await undo(builder);
    expect(values(builder)).toEqual(['OneTwo', 'Next']);
  });

  it('redo splits again, with the caret at the start of the second block', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Enter}');
    await undo(builder);
    await redo(builder);
    expect(values(builder)).toEqual(['One', 'Two']);
    await typed(builder, '>');
    expect(values(builder)).toEqual(['One', '>Two']);
  });

  it('keeps the marks of each part, and writes what Markdown needs escaped', async () => {
    const builder = await mountBuilder(markdown('**bold** - end'));
    await put(builder, item(builder, 0), 2);
    await typed(builder, '{Enter}');
    expect(values(builder)).toEqual(['**bo**', '**ld** - end']);
    await put(builder, item(builder, 1), 3);
    await typed(builder, '{Enter}');
    expect(values(builder)).toEqual(['**bo**', '**ld**', '\\- end']);
    expect(contentOf(item(builder, 2))?.textContent).toBe('- end');
  });

  it('gives two headings of the same level', async () => {
    const builder = await mountBuilder(block('heading', 'OneTwo', '{"level":3}'));
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Enter}');
    expect(typesOf(builder)).toEqual(['heading', 'heading']);
    expect(builder.value).toBe(`${block('heading', 'One', '{"level":3}')}\n${block('heading', 'Two', '{"level":3}')}`);
    // And Backspace joins them back: nothing of the second says anything the first does not.
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(block('heading', 'OneTwo', '{"level":3}'));
  });

  it('gives two items of a list', async () => {
    const builder = await mountBuilder(block('list', p('OneTwo', 'list-item')));
    await put(builder, inner(item(builder, 0))[0], 3);
    await typed(builder, '{Enter}');
    expect(builder.value).toBe(block('list', `${p('One', 'list-item')}\n${p('Two', 'list-item')}`));
    expect(focused()).toBe(contentOf(inner(item(builder, 0))[1]));
    await undo(builder);
    expect(builder.value).toBe(block('list', p('OneTwo', 'list-item')));
  });

  it('at the very start, puts an empty block before and keeps the caret in the text', async () => {
    const builder = await mountBuilder(block('heading', 'Title'));
    await put(builder, item(builder, 0));
    await typed(builder, '{Enter}');
    expect(typesOf(builder)).toEqual(['paragraph', 'heading']);
    expect(values(builder)).toEqual(['', 'Title']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await typed(builder, '>');
    expect(values(builder)).toEqual(['', '>Title']);
    await undo(builder);
    await undo(builder);
    expect(values(builder)).toEqual(['Title']);
    await redo(builder);
    expect(values(builder)).toEqual(['', 'Title']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
  });

  it('stays the editor’s where the builder does not offer the type', async () => {
    const builder = await mountBuilder(p('OneTwo'), 'allowed-blocks="heading"');
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Enter}');
    expect(values(builder)).toEqual(['One\nTwo']);
  });

  it('stays the editor’s in code, and in a list or a quote of Markdown', async () => {
    const builder = await mountBuilder(`${block('code', 'onetwo')}\n${markdown('- onetwo')}\n${markdown('> said')}`);
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Enter}');
    await put(builder, item(builder, 1), 3);
    await typed(builder, '{Enter}');
    await put(builder, item(builder, 2), 2);
    await typed(builder, '{Enter}');
    expect(blocks(builder).length).toBe(3);
    expect(values(builder)).toEqual(['one\ntwo', '- one\n- two', '> sa\n>\n> id']);
  });
});

describe('Backspace after a split', () => {
  const htmlBlock = (value: string, type = 'paragraph') => block(type, value, '{"textType":"html"}');

  it.each([
    ['plain, a space', p('One two'), 4],
    ['plain, two lines', p('One\nTwo'), 3],
    ['markdown, a space the split dropped', markdown('One two'), 4],
    ['markdown, marks', markdown('**bold text** end'), 3],
    ['HTML', htmlBlock('<p>OneTwo</p>'), 3],
    ['HTML, a heading', htmlBlock('<h2>Title</h2>', 'heading'), 2],
    ['a heading of level 3, at its start', block('heading', 'Title', '{"level":3}'), 0],
    ['a heading of the default level, at its start', block('heading', 'Title'), 0],
  ])('right after it gives the exact text back: %s', async (_label, value, offset) => {
    const builder = await mountBuilder(value);
    await put(builder, item(builder, 0), offset);
    await typed(builder, '{Enter}');
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(value);
    expect(blocks(builder).length).toBe(1);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    // A change of its own: undone, the split is there again; then undone too.
    await undo(builder);
    expect(blocks(builder).length).toBe(2);
    await undo(builder);
    expect(builder.value).toBe(value);
    await redo(builder);
    await redo(builder);
    expect(builder.value).toBe(value);
  });

  it('puts the caret where it split', async () => {
    const builder = await mountBuilder(p('One two'));
    await put(builder, item(builder, 0), 4);
    await typed(builder, '{Enter}');
    await typed(builder, '{Backspace}');
    await typed(builder, '|');
    expect(values(builder)).toEqual(['One |two']);
  });

  it('once something else changed, joins the two documents at the seam', async () => {
    const builder = await mountBuilder(htmlBlock('<p><strong>bold</strong> end</p>'));
    await put(builder, item(builder, 0), 2);
    await typed(builder, '{Enter}');
    await typed(builder, 'x');
    await put(builder, item(builder, 1));
    await typed(builder, '{Backspace}');
    expect(values(builder)).toEqual(['<p><strong>boxld</strong> end</p>']);
    await typed(builder, '|');
    expect(contentOf(item(builder, 0))?.textContent).toBe('bo|xld end');
  });
});

describe('keys that come before the builder has drawn a split', () => {
  const key = (target: Element, name: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true }));

  it('Enter and a key typed in the same task do not repeat the text', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    const content = contentOf(item(builder, 0)) as HTMLElement;
    key(content, 'Enter');
    // Typed while the first editor still has the focus: the key, then its text. It goes to the second part (KM-47).
    key(content, 'x');
    document.execCommand('insertText', false, 'x');
    await settle(builder);
    expect(values(builder)).toEqual(['One', 'xTwo']);
  });

  it('text that comes without a key goes to the second part too', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    const content = contentOf(item(builder, 0)) as HTMLElement;
    key(content, 'Enter');
    content.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true }));
    await settle(builder);
    expect(values(builder)).toEqual(['One', 'xTwo']);
  });

  it('two Enters in the same task make an empty block between the parts', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    const content = contentOf(item(builder, 0)) as HTMLElement;
    key(content, 'Enter');
    key(content, 'Enter');
    await settle(builder);
    expect(values(builder)).toEqual(['One', '', 'Two']);
  });
});

describe('a heading holds one line', () => {
  const heading = () => mountBuilder(block('heading', 'OneTwo'));

  it('Shift-Enter does what Enter does: in the middle it splits, at the end it makes a paragraph', async () => {
    const builder = await heading();
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Shift>}{Enter}{/Shift}');
    expect(typesOf(builder)).toEqual(['heading', 'heading']);
    expect(values(builder)).toEqual(['One', 'Two']);
    await put(builder, item(builder, 1), 'end');
    await typed(builder, '{Shift>}{Enter}{/Shift}');
    expect(typesOf(builder)).toEqual(['heading', 'heading', 'paragraph']);
  });

  it('takes no line break from an on-screen keyboard either', async () => {
    const builder = await heading();
    await put(builder, item(builder, 0), 3);
    const event = new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
    contentOf(item(builder, 0))?.dispatchEvent(event);
    await settle(builder);
    expect(event.defaultPrevented).toBe(true);
    expect(values(builder)).toEqual(['One', 'Two']);
  });

  it('takes pasted lines as one line; a paragraph takes them as they are', async () => {
    const paste = async (builder: Builder) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'a\r\nb\n\nc');
      contentOf(item(builder, 0))?.dispatchEvent(clipboardEvent('paste', data));
      await settle(builder);
    };
    const builder = await heading();
    await put(builder, item(builder, 0), 'end');
    await paste(builder);
    expect(values(builder)).toEqual(['OneTwoa b c']);
    const other = await mountBuilder(p(''));
    await put(other, item(other, 0), 'end');
    await paste(other);
    expect(values(other)[0]).toContain('\n');
  });

  it.each([
    ['a line end after it, as a copied line has', 'Title\n', 'T Title'],
    ['line ends around it', '\r\nTitle\r\n\r\n', 'T Title'],
    ['lines, with line ends around them', '\na\nb\n', 'T a b'],
    ['nothing but line ends', '\n\n', 'T '],
  ])('takes a pasted text without its line breaks: %s', async (_label, text, value) => {
    const builder = await mountBuilder(block('heading', 'T '));
    await put(builder, item(builder, 0), 'end');
    const data = new DataTransfer();
    data.setData('text/plain', text);
    // As a paste of the clipboard: aimed at the paragraph of the caret.
    contentOf(item(builder, 0))?.firstElementChild?.dispatchEvent(clipboardEvent('paste', data));
    await settle(builder);
    expect(values(builder)).toEqual([value]);
  });

  it('leaves Shift-Enter in a paragraph as a line of it', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    await typed(builder, '{Shift>}{Enter}{/Shift}');
    expect(values(builder)).toEqual(['One\nTwo']);
  });
});

describe('Backspace at the start of a block in a container of the page', () => {
  const tone = '{"tone":"danger","title":"Stop"}';

  it('turns a container that says nothing into a paragraph, when its only block is empty', async () => {
    for (const name of ['acme/callout', 'acme/aside']) {
      const builder = await mountBuilder(`${p('a')}\n${block(name, p(''))}`);
      await put(builder, inner(item(builder, 1))[0]);
      await typed(builder, '{Backspace}');
      expect(builder.value).toBe(`${p('a')}\n${p('')}`);
      expect(focused()).toBe(contentOf(item(builder, 1)));
      await undo(builder);
      expect(builder.value).toBe(`${p('a')}\n${block(name, p(''))}`);
    }
  });

  it('keeps the tone and the title of a callout: only the focus moves', async () => {
    const value = `${p('a')}\n${block('acme/callout', p(''), tone)}`;
    const builder = await mountBuilder(value);
    await put(builder, inner(item(builder, 1))[0]);
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(value);
    expect(focused()).toBe(contentOf(item(builder, 0)));
  });

  it('keeps them through a delete and a join inside it', async () => {
    const builder = await mountBuilder(block('acme/callout', `${p('')}\n${p('b')}\n${p('c')}`, tone), '');
    await put(builder, inner(item(builder, 0))[2]);
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(block('acme/callout', `${p('')}\n${p('bc')}`, tone));
    // The first block, with text: it stays, as in a quote.
    await put(builder, inner(item(builder, 0))[1]);
    await typed(builder, '{Backspace}{Backspace}');
    expect(builder.value).toBe(block('acme/callout', p('bc'), tone));
  });
});

describe('the values of an enumeration in the settings', () => {
  const options = async (builder: Builder) => {
    await select(builder, item(builder, 0));
    await userEvent.click(toolbarButton(builder, 'settings') as HTMLElement);
    await settle(builder);
    const field = builder.querySelector<HTMLSelectElement>('.km-block-builder__settings [data-setting="tone"]') as HTMLSelectElement;
    return Array.from(field.options).map(option => option.textContent);
  };

  it('are shown as they are without labels', async () => {
    const builder = await mountBuilder(block('acme/callout', p('a')));
    expect(await options(builder)).toEqual(['info', 'warning', 'danger']);
  });

  it('have the labels of `labels`, in French for the callout', async () => {
    const builder = await mountBuilder(block('acme/callout', p('a')));
    builder.labels = { ...fr, ...calloutLabelsFr };
    await settle(builder);
    expect(await options(builder)).toEqual(['Information', 'Avertissement', 'Danger']);
  });

  it('take the label of the attribute’s name, for every type that has it, then the raw value', async () => {
    const builder = await mountBuilder(block('acme/callout', p('a')));
    builder.labels = { 'tone.info': 'Note', 'acme/callout.tone.danger': 'Peril' };
    await settle(builder);
    expect(await options(builder)).toEqual(['Note', 'warning', 'Peril']);
  });
});

describe('a quote with a citation, its only paragraph empty', () => {
  const cited = (textType = 'plain', citation = 'Ada Lovelace') =>
    `${p('Before')}\n<!-- km:quote ${JSON.stringify({ citation })} -->\n<!-- km:paragraph ${JSON.stringify({ textType })} -->\n\n<!-- /km:paragraph -->\n<!-- /km:quote -->`;
  const inQuote = (builder: Builder) => inner(item(builder, 1))[0];
  const whole = async (builder: Builder) => {
    expect(typesOf(builder)).toEqual(['paragraph', 'quote']);
    expect(builder.value).toContain('"citation":"Ada Lovelace"');
    expect(focused()).toBe(contentOf(inQuote(builder)));
  };

  it.each(['{Backspace}', '{Enter}'])('keeps the citation as a paragraph after with %s; undo gives the quote back', async keys => {
    const builder = await mountBuilder(cited());
    await put(builder, inQuote(builder));
    await typed(builder, keys);
    expect(typesOf(builder)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(values(builder)).toEqual(['Before', '', 'Ada Lovelace']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await undo(builder);
    await whole(builder);
    await redo(builder);
    expect(values(builder)).toEqual(['Before', '', 'Ada Lovelace']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await undo(builder);
    await whole(builder);
  });

  it('writes the citation as the text type reads it back', async () => {
    const builder = await mountBuilder(cited('markdown', '# *Ada*'));
    await put(builder, inQuote(builder));
    await typed(builder, '{Backspace}');
    expect(contentOf(item(builder, 2))?.innerHTML).toBe('<p># *Ada*</p>');
  });
});

describe('Backspace in an empty first block at the top of the page', () => {
  const cell = (...content: string[]) => block('column', content.join('\n'));
  const listItem = (text: string) => block('list-item', text);
  const columnOf = (builder: Builder, index: number) => inner(inner(item(builder, 0))[index]);

  it.each([
    ['a list', block('list', `${listItem('')}\n${listItem('Two')}`), (builder: Builder) => inner(item(builder, 0))],
    ['a quote', block('quote', `${p('')}\n${p('Two')}`), (builder: Builder) => inner(item(builder, 0))],
    ['a column', block('columns', `${cell(p(''), p('Two'))}\n${cell(p('c'))}`), (builder: Builder) => columnOf(builder, 0)],
  ])('of %s removes it, the caret at the start of the next one; undo gives it back', async (_name, value, blocksOf) => {
    const builder = await mountBuilder(value);
    await put(builder, blocksOf(builder)[0]);
    await typed(builder, '{Backspace}');
    expect(blocksOf(builder)).toHaveLength(1);
    expect(focused()).toBe(contentOf(blocksOf(builder)[0]));
    await typed(builder, '|');
    expect(editorOf(blocksOf(builder)[0]).value).toBe('|Two');
    await undo(builder);
    await undo(builder);
    expect(builder.value).toBe(value);
    expect(focused()).toBe(contentOf(blocksOf(builder)[0]));
    await redo(builder);
    expect(blocksOf(builder)).toHaveLength(1);
    expect(focused()).toBe(contentOf(blocksOf(builder)[0]));
  });

  it('of a column it was all of leaves the column empty, and goes to the next one', async () => {
    const value = block('columns', `${cell(p(''))}\n${cell(p('c'))}`);
    const builder = await mountBuilder(value);
    await put(builder, columnOf(builder, 0)[0]);
    await typed(builder, '{Backspace}');
    expect(columnOf(builder, 0)).toHaveLength(0);
    expect(focused()).toBe(contentOf(columnOf(builder, 1)[0]));
    await undo(builder);
    expect(builder.value).toBe(value);
    expect(focused()).toBe(contentOf(columnOf(builder, 0)[0]));
  });
});

describe('lines that are dropped, or pasted as HTML only, into a heading', () => {
  const data = (formats: Record<string, string>) => {
    const transfer = new DataTransfer();
    for (const [format, value] of Object.entries(formats)) transfer.setData(format, value);
    return transfer;
  };
  /** A paste, or a drop at the end of the line of text of a block. */
  const give = async (builder: Builder, how: 'paste' | 'drop', formats: Record<string, string>) => {
    const content = contentOf(item(builder, 0)) as HTMLElement;
    const transfer = data(formats);
    if (how === 'paste') content.dispatchEvent(clipboardEvent('paste', transfer));
    else {
      const line = content.firstElementChild as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(line);
      const box = range.getBoundingClientRect();
      content.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: box.right - 1, clientY: box.top + box.height / 2 }));
    }
    await settle(builder);
  };
  const heading = async (textType = 'plain') => {
    const builder = await mountBuilder(block('heading', 'Title', `{"textType":"${textType}"}`));
    await put(builder, item(builder, 0), 'end');
    return builder;
  };
  const lines: [string, Record<string, string>][] = [
    ['text', { 'text/plain': ' a\r\nb\n\nc\n' }],
    ['text and HTML', { 'text/plain': 'a\nb\nc', 'text/html': '<p>a</p><p>b</p><p>c</p>' }],
    ['HTML only, several paragraphs', { 'text/html': '<p>a</p><p><strong>b</strong></p><p></p><p>c</p>' }],
    ['HTML only, line breaks', { 'text/html': '<p>a<br>b<br>c</p>' }],
  ];

  describe.each(['paste', 'drop'] as const)('on a %s', how => {
    it.each(lines)('are one line, of %s', async (_name, formats) => {
      const builder = await heading();
      await give(builder, how, formats);
      expect(blocks(builder)).toHaveLength(1);
      expect(values(builder)).toEqual(['Titlea b c']);
      await undo(builder);
      expect(values(builder)).toEqual(['Title']);
      await redo(builder);
      expect(values(builder)).toEqual(['Titlea b c']);
      // The caret is back where it was.
      await undo(builder);
      await typed(builder, '|');
      expect(values(builder)).toEqual(['Title|']);
    });

    it('are one line in Markdown too, of HTML only', async () => {
      const builder = await heading('markdown');
      await give(builder, how, { 'text/html': '<p>a</p><p>b</p>' });
      expect(values(builder)).toEqual(['Titlea b']);
    });

    it('stay lines in a paragraph', async () => {
      const builder = await mountBuilder(p('Title'));
      await put(builder, item(builder, 0), 'end');
      await give(builder, how, { 'text/html': '<p>a</p><p>b</p>' });
      expect(values(builder)[0]).toContain('\n');
    });
  });
});

describe('a paste into a heading of a type that reads another format than text', () => {
  const paste = async (textType: string, value: string, formats: Record<string, string>) => {
    const builder = await mountBuilder(block('heading', value, `{"textType":"${textType}"}`));
    await put(builder, item(builder, 0), 'end');
    const transfer = new DataTransfer();
    for (const [format, data] of Object.entries(formats)) transfer.setData(format, data);
    contentOf(item(builder, 0))?.dispatchEvent(clipboardEvent('paste', transfer));
    await settle(builder);
    return builder;
  };

  it.each<[string, Record<string, string>]>([
    ['paragraphs', { 'text/html': '<p>aa</p><p>bb</p>' }],
    ['a list', { 'text/html': '<ul><li>aa</li><li>bb</li></ul>' }],
    ['a line break', { 'text/html': 'aa<br>bb' }],
    ['paragraphs beside a text of one line', { 'text/plain': 'aa bb', 'text/html': '<p>aa</p><p>bb</p>' }],
  ])('is one line in the HTML type: %s', async (_name, formats) => {
    const builder = await paste('html', '<h2>T</h2>', formats);
    expect(values(builder)).toEqual(['<h2>Taa bb</h2>']);
  });

  it('is one line in the RTF type, from RTF alone', async () => {
    const builder = await paste('rtf', '{\\rtf1\\ansi T}', { 'text/rtf': '{\\rtf1\\ansi aa\\par bb\\par}' });
    expect(blocks(builder)).toHaveLength(1);
    expect(contentOf(item(builder, 0))?.innerHTML).toBe('<p>Taa bb</p>');
    expect(values(builder)[0]).toContain('Taa bb');
    expect(values(builder)[0]).not.toContain('\\par bb');
  });
});
