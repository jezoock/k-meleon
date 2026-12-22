import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { mount, nextFrame } from '../../../test/helpers/browser';

// The clipboard of the editor (KM-14): what copy and cut write by format (plain text as the type says, the HTML of the rich view
// through the safety of the schema), what the source view copies and pastes, and pasting between editors of different types.

type Editor = HTMLKmEditorElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

/** The HTML that the editor shows, without the attributes the engine adds. */
const html = (editor: Element) =>
  content(editor).innerHTML.replace(/ (class|data-[\w-]+|contenteditable|spellcheck|translate|role|aria-[\w-]+|autocapitalize|autocorrect|tabindex|id)="[^"]*"/g, '');

const editorOf = async (type: string, value: string, attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor ${type ? `type="${type}"` : ''} ${attributes}></km-editor>`);
  if (type) await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${type}`)).toBe(true));
  await editor.setValue(value);
  return editor;
};

/** Copies (or cuts) the selection of an editor: what the clipboard got, by format. */
const copy = (editor: Element, name: 'copy' | 'cut' = 'copy') => {
  const clipboardData = new DataTransfer();
  const event = new ClipboardEvent(name, { clipboardData, bubbles: true, cancelable: true });
  content(editor).dispatchEvent(event);
  return { data: clipboardData, types: Array.from(clipboardData.types).sort(), event };
};

/** Pastes clipboard data into an editor, as the browser does. */
const paste = (editor: Element, data: DataTransfer | Record<string, string>) => {
  let clipboardData = data as DataTransfer;
  if (!(data instanceof DataTransfer)) {
    clipboardData = new DataTransfer();
    Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  }
  content(editor).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
};

const selectAll = async (editor: Editor) => {
  await editor.setFocus({ at: 'end' });
  await editor.exec('select-all');
  await nextFrame();
};

describe('copy', () => {
  describe('from the rich view', () => {
    it('writes the source as plain text and the rendering as HTML, for Markdown', async () => {
      const editor = await editorOf('markdown', '# Title\n\nSome **bold** and a [link](https://example.com "T") and `code`.\n\n```js\nlet x;\n```\n\n3. three');
      await selectAll(editor);
      const { data, types, event } = copy(editor);
      expect(event.defaultPrevented).toBe(true);
      expect(types).toEqual(['text/html', 'text/plain']);
      expect(data.getData('text/plain')).toBe('# Title\n\nSome **bold** and a [link](https://example.com "T") and `code`.\n\n```js\nlet x;\n```\n\n3. three');
      const copied = new DOMParser().parseFromString(data.getData('text/html'), 'text/html').body;
      expect(copied.querySelector('h1')?.textContent).toBe('Title');
      expect(copied.querySelector('strong')?.textContent).toBe('bold');
      expect(copied.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
      expect(copied.querySelector('a')?.getAttribute('title')).toBe('T');
      expect(copied.querySelector('pre > code')?.className).toBe('language-js');
      expect(copied.querySelector('ol')?.getAttribute('start')).toBe('3');
    });

    it('leaks no class, style or attribute of the engine, but what a paste in another k-meleon editor needs', async () => {
      const editor = await editorOf('markdown', '# Title\n\nSome **bold**, [link](https://example.com) and ![alt](https://example.com/i.png).\n\n- one\n- two');
      await selectAll(editor);
      const written = copy(editor).data.getData('text/html');
      const copied = new DOMParser().parseFromString(written, 'text/html').body;
      const attributes = new Set<string>();
      copied.querySelectorAll('*').forEach(element => Array.from(element.attributes).forEach(attribute => attributes.add(`${element.localName}[${attribute.name}]`)));
      expect([...attributes].sort()).toEqual(['a[href]', 'h1[data-pm-slice]', 'img[alt]', 'img[src]'].sort());
      expect(written).not.toMatch(/ProseMirror|contenteditable|km-editor|style=|class=|draggable|spellcheck|translate/);
    });

    it('writes plain text only for plain text, which has no HTML of its own', async () => {
      const editor = await editorOf('', 'one **two**\nthree');
      await selectAll(editor);
      const { data, types } = copy(editor);
      expect(types).toEqual(['text/plain']);
      expect(data.getData('text/plain')).toBe('one **two**\nthree');
    });

    it('copies a selection inside a block as inline content that joins what it is pasted into', async () => {
      const source = await editorOf('markdown', 'a **bold word** here');
      await source.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}');
      expect(getSelection()?.toString()).toBe('bold');
      const clipboard = copy(source);
      expect(clipboard.data.getData('text/plain')).toBe('**bold**');

      const target = await editorOf('markdown', 'before after');
      await target.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
      paste(target, clipboard.data);
      expect(html(target)).toBe('<p>before <strong>bold</strong>after</p>');
    });

    it('does nothing for an empty selection: the browser does its own', async () => {
      const editor = await editorOf('markdown', 'abc');
      await editor.setFocus({ at: 'end' });
      const { types, event } = copy(editor);
      expect(types).toEqual([]);
      expect(event.defaultPrevented).toBe(false);
    });

    it('cuts: the same clipboard, and the selection is deleted, as one undo step', async () => {
      const editor = await editorOf('markdown', 'a **b** c');
      await selectAll(editor);
      const { data, types } = copy(editor, 'cut');
      expect(types).toEqual(['text/html', 'text/plain']);
      expect(data.getData('text/plain')).toBe('a **b** c');
      expect(editor.value).toBe('');
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('a **b** c');
    });

    it('does not cut from a read-only editor, which can be copied from', async () => {
      const editor = await editorOf('markdown', 'a **b**', 'readonly');
      await selectAll(editor);
      expect(copy(editor).data.getData('text/plain')).toBe('a **b**');
      const cut = copy(editor, 'cut');
      expect(editor.value).toBe('a **b**');
      expect(cut.types).toEqual([]);
    });
  });

  describe('from the source view', () => {
    it('writes plain text only, whatever the type', async () => {
      const editor = await editorOf('markdown', '# Title\n\n**bold** [l](https://example.com)');
      await editor.exec('toggle-source');
      await selectAll(editor);
      const { data, types } = copy(editor);
      expect(types).toEqual(['text/plain']);
      expect(data.getData('text/plain')).toBe('# Title\n\n**bold** [l](https://example.com)');
    });

    it('cuts the selected text as plain text', async () => {
      const editor = await editorOf('markdown', 'one **two** three');
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard(
        '{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}',
      );
      const { data, types } = copy(editor, 'cut');
      expect(types).toEqual(['text/plain']);
      expect(data.getData('text/plain')).toBe('**two**');
      expect(editor.value).toBe('one  three');
    });
  });
});

describe('paste', () => {
  describe('into the source view', () => {
    it('inserts plain text only, as it is: never markup, never read as Markdown', async () => {
      const editor = await editorOf('markdown', '', 'mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      await editor.setFocus();
      paste(editor, { 'text/plain': '# not a heading\n\n**not bold** [x](y)\r\n  indented', 'text/html': '<h1>rich</h1><p><b>rich</b></p>' });
      expect(editor.value).toBe('# not a heading\n\n**not bold** [x](y)\n  indented');
      expect(content(editor).querySelector('h1, b, strong, p')).toBeNull();
      // Typing goes on after it.
      await userEvent.keyboard('!');
      expect(editor.value.endsWith('indented!')).toBe(true);
    });

    it('takes the text of HTML when the clipboard has nothing else', async () => {
      const editor = await editorOf('markdown', 'x', 'mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      await editor.setFocus({ at: 'end' });
      paste(editor, { 'text/html': '<p>one</p><p>two <b>bold</b></p><script>alert(1)</script>' });
      expect(editor.value.startsWith('x')).toBe(true);
      expect(editor.value).toContain('two bold');
      expect(editor.value).not.toContain('<');
      expect(editor.value).not.toContain('alert');
    });
  });

  describe('between editors of different types', () => {
    it('Markdown into plain text: the Markdown source, as the text the clipboard carries', async () => {
      const markdown = await editorOf('markdown', '# Title\n\nSome **bold** and a [link](https://example.com).\n\n- a\n- b');
      await selectAll(markdown);
      const clipboard = copy(markdown);

      const plain = await editorOf('', '');
      await plain.setFocus();
      paste(plain, clipboard.data);
      // Plain text reads text/plain only, as the type says; the HTML is not read.
      expect(plain.value).toBe('# Title\n\nSome **bold** and a [link](https://example.com).\n\n- a\n- b');
      expect(html(plain)).not.toMatch(/<(h1|strong|ul|a)\b/);
    });

    it('plain text into Markdown: read as Markdown source', async () => {
      const plain = await editorOf('', '## Plain\nwith **bold**\nand `code`');
      await selectAll(plain);
      const clipboard = copy(plain);
      expect(clipboard.types).toEqual(['text/plain']);

      const markdown = await editorOf('markdown', '');
      await markdown.setFocus();
      paste(markdown, clipboard.data);
      // The line end inside the paragraph is a soft break: the line stays.
      expect(html(markdown)).toBe('<h2>Plain</h2><p>with <strong>bold</strong><span><br></span>and <code>code</code></p>');
      expect(markdown.value).toBe('## Plain\n\nwith **bold**\nand `code`');
    });

    it('Markdown into Markdown: the rendering comes through the HTML, with what it holds', async () => {
      const value =
        '# Title\n\nSome **bold**, *italic*, ~~gone~~, `code` and a [link](https://example.com "T").\n\n> quote\n\n```js\nlet x = 1;\n```\n\n3. three\n4. four\n\n- a\n- b\n\n---';
      const source = await editorOf('markdown', value);
      await selectAll(source);
      const clipboard = copy(source);

      const target = await editorOf('markdown', '');
      await target.setFocus();
      paste(target, clipboard.data);
      expect(target.value).toBe(value);
    });

    it('Markdown into Markdown, in the middle of a paragraph, splits the paragraph around the blocks it brings', async () => {
      const source = await editorOf('markdown', '- one\n- two\n\npara');
      await selectAll(source);
      const clipboard = copy(source);
      const target = await editorOf('markdown', 'start end');
      await target.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
      paste(target, clipboard.data);
      // A pasted list and paragraph split the paragraph they land in.
      expect(target.value).toBe('start\n\n- one\n- two\n\npara\n\nend');
    });

    it('HTML from elsewhere into plain text: the text, one paragraph per block', async () => {
      const plain = await editorOf('', '');
      await plain.setFocus();
      paste(plain, { 'text/html': '<h1>Title</h1><p>one <b>two</b></p><script>alert(1)</script>' });
      expect(plain.value).toBe('Title\none two');
    });

    it('HTML from elsewhere into Markdown: rich content, and nothing unsafe', async () => {
      const markdown = await editorOf('markdown', '');
      await markdown.setFocus();
      paste(markdown, {
        'text/html':
          '<h2 onclick="x()">T</h2><p><a href="javascript:alert(1)">bad</a> <a href="https://example.com">good</a> <img src="data:text/html,x" alt="img"></p><iframe src="https://x"></iframe>',
      });
      expect(html(markdown)).toBe('<h2>T</h2><p>bad <a href="https://example.com">good</a> img</p>');
    });

    it('goes through the types the other way too: plain to plain keeps the lines and blank lines', async () => {
      const first = await editorOf('', 'one\n\ntwo\n  three');
      await selectAll(first);
      const clipboard = copy(first);
      const second = await editorOf('', '');
      await second.setFocus();
      paste(second, clipboard.data);
      expect(second.value).toBe('one\n\ntwo\n  three');
    });
  });
});
