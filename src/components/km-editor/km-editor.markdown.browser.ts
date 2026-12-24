import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { accessibleNode, clipboardEvent, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// The Markdown type in a browser (KM-11): the input rules while typing, and the paste of HTML (Google Docs, Word, web pages),
// plain text (read as Markdown), code and URLs, with real events and a real DOM.

type Editor = HTMLKmEditorElement;

/** The editable element of an editor (the engine's). */
const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

/** An editor of the Markdown type, loaded, with the caret at the end. */
const markdownEditor = async (value = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" value="${value}"></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

/** The HTML that the editor shows, without the attributes the engine adds. */
const html = (editor: Element) => content(editor).innerHTML.replace(/ (class|data-[\w-]+|contenteditable|spellcheck|translate|role|aria-[\w-]+)="[^"]*"/g, '');

/** Pastes clipboard data, as the browser does: a `paste` event with a `DataTransfer` on the editable element. */
const paste = (editor: Element, data: Record<string, string>) => {
  const clipboardData = new DataTransfer();
  Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  const event = clipboardEvent('paste', clipboardData);
  content(editor).dispatchEvent(event);
  return event;
};

/** Types text and keys (`{Enter}`, `{Backspace}`). */
const type = (text: string) => userEvent.keyboard(text);

describe('the Markdown type in a browser', () => {
  describe('input rules', () => {
    it.each([
      ['# ', 'h1'],
      ['### ', 'h3'],
      ['###### ', 'h6'],
    ])('%s makes a heading', async (typed, tag) => {
      const editor = await markdownEditor();
      await type(`${typed}Title`);
      expect(html(editor)).toBe(`<${tag}>Title</${tag}>`);
      expect(editor.value).toBe(`${typed}Title`);
    });

    it('makes a bullet list with a dash, an ordered list with its number, a quote', async () => {
      const bullets = await markdownEditor();
      await type('- one{Enter}two');
      expect(html(bullets)).toBe('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
      expect(bullets.value).toBe('- one\n- two');

      const ordered = await markdownEditor();
      await type('7. seven');
      expect(html(ordered)).toBe('<ol start="7"><li><p>seven</p></li></ol>');
      expect(ordered.value).toBe('7. seven');

      const quote = await markdownEditor();
      await type('> quoted');
      expect(html(quote)).toBe('<blockquote><p>quoted</p></blockquote>');
    });

    it('makes a code block with a fence and Enter, or a space', async () => {
      const enter = await markdownEditor();
      await type('```js{Enter}const a = 1;');
      expect(html(enter)).toBe('<pre><code>const a = 1;</code></pre>');
      expect(enter.value).toBe('```js\nconst a = 1;\n```');

      const space = await markdownEditor();
      await type('``` x');
      expect(html(space)).toBe('<pre><code>x</code></pre>');
    });

    it('applies bold, italic and strikethrough when the closing delimiter is typed', async () => {
      const editor = await markdownEditor();
      await type('a **b** c *d* e ~~f~~ g');
      expect(html(editor)).toBe('<p>a <strong>b</strong> c <em>d</em> e <s>f</s> g</p>');
      expect(editor.value).toBe('a **b** c *d* e ~~f~~ g');
    });

    it('does not fire * inside a ** that is still being typed', async () => {
      const editor = await markdownEditor();
      await type('**bold*');
      expect(html(editor)).toBe('<p>**bold*</p>');
      await type('*');
      expect(html(editor)).toBe('<p><strong>bold</strong></p>');
    });

    it('is undone by Backspace right after the conversion', async () => {
      const editor = await markdownEditor();
      await type('## ');
      expect(html(editor)).toBe('<h2><br></h2>');
      await userEvent.keyboard('{Backspace}');
      expect(html(editor)).toBe('<p>## </p>');
      await type('x');
      expect(html(editor)).toBe('<p>## x</p>');

      const bold = await markdownEditor();
      await type('**b**');
      await userEvent.keyboard('{Backspace}');
      expect(html(bold)).toBe('<p>**b**</p>');
    });

    it('is one undo step, and what follows is another', async () => {
      const editor = await markdownEditor();
      await type('# Hi');
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(html(editor)).toBe('<h1><br></h1>');
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(html(editor)).toBe('<p>#</p>');
    });

    it('does not apply in a code block or in inline code', async () => {
      const code = await markdownEditor();
      await type('```{Enter}## - **a** ');
      expect(html(code)).toBe('<pre><code>## - **a** </code></pre>');

      const inline = await markdownEditor('`x`');
      await type('**a**');
      expect(html(inline)).toBe('<p><code>x**a**</code></p>');
    });

    it('is active in the rich view of the type: another type has none', async () => {
      const plain = await mount<Editor>('<km-editor></km-editor>');
      await plain.setFocus({ at: 'end' });
      await nextFrame();
      await type('## a');
      expect(plain.value).toBe('## a');
      expect(content(plain).querySelector('h2')).toBeNull();
    });
  });

  describe('paste', () => {
    it('reads the HTML of other sites: headings, lists, links, emphasis; unknown elements keep their text', async () => {
      const editor = await markdownEditor();
      paste(editor, {
        'text/html':
          '<div class="x" style="color:red"><h2 id="a">Title</h2><p>Some <b>bold</b>, <i>italic</i>, <del>gone</del>, <code>code</code> and <a href="https://example.com/a?b=1" onclick="alert(1)">a link</a>.</p><ul><li>one</li><li>two</li></ul><custom-tag>kept text</custom-tag><!-- comment --><script>alert(1)</script></div>',
      });
      expect(html(editor)).toBe(
        '<h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em>, <s>gone</s>, <code>code</code> and <a href="https://example.com/a?b=1">a link</a>.</p><ul><li><p>one</p></li><li><p>two</p></li></ul><p>kept text</p>',
      );
      expect(editor.value).toBe('## Title\n\nSome **bold**, *italic*, ~~gone~~, `code` and [a link](https://example.com/a?b=1).\n\n- one\n- two\n\nkept text');
    });

    it('reads Google Docs: the normal-weight wrapper is not bold, and the styles of spans are marks', async () => {
      const editor = await markdownEditor();
      paste(editor, {
        'text/html':
          '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38"><span style="font-size:11pt;font-weight:700;">Bold</span><span style="font-size:11pt;font-weight:400;"> plain </span><span style="font-style:italic;">italic</span><span style="text-decoration:line-through;"> struck</span></p></b><br class="Apple-interchange-newline">',
      });
      expect(html(editor)).toBe('<p><strong>Bold</strong> plain <em>italic</em><s> struck</s></p>');
    });

    it('reads Word: list paragraphs become lists, the markup of Word is dropped', async () => {
      const editor = await markdownEditor();
      paste(editor, {
        'text/html':
          '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><p class="MsoNormal">Intro <b style="mso-bidi-font-weight:normal">bold</b><o:p></o:p></p><p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">&#183;<span>&nbsp;&nbsp;</span></span><![endif]>First</p><p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">&#183;</span>Second</p><!--EndFragment--></body></html>',
      });
      expect(html(editor)).toBe('<p>Intro <strong>bold</strong></p><ul><li><p>First</p></li><li><p>Second</p></li></ul>');
    });

    it('drops an image whose source is not safe, and keeps its alt text; a link that is not safe keeps its text', async () => {
      const editor = await markdownEditor();
      paste(editor, {
        'text/html':
          '<p><img src="javascript:alert(1)" alt="the alt"><img src="https://example.com/i.png" alt="ok"> <a href="javascript:alert(1)">bad link</a><a href=" jav&#x09;ascript:alert(1)">obfuscated</a></p>',
      });
      expect(html(editor)).toBe('<p>the alt<img src="https://example.com/i.png" alt="ok"> bad linkobfuscated</p>');
    });

    it('keeps an ordered list pasted into an empty paragraph, and clamps its start to an integer from 0 to 999999999', async () => {
      for (const [start, expected] of [
        ['', '1. a'],
        ['99999999999', '999999999. a'],
        ['1e10', '999999999. a'],
        ['-1', '0. a'],
        ['1.5', '1. a'],
        ['7', '7. a'],
      ]) {
        const editor = await markdownEditor();
        paste(editor, { 'text/html': `<ol${start ? ` start="${start}"` : ''}><li>a</li></ol>` });
        expect(editor.value, start).toBe(expected);
      }
    });

    it('reads plain text as Markdown source', async () => {
      const editor = await markdownEditor();
      paste(editor, { 'text/plain': '# Title\n\nSome **bold** and a [link](https://example.com).\n\n- a\n- b' });
      expect(html(editor)).toBe('<h1>Title</h1><p>Some <strong>bold</strong> and a <a href="https://example.com">link</a>.</p><ul><li><p>a</p></li><li><p>b</p></li></ul>');
    });

    it('prefers the HTML when the clipboard has both', async () => {
      const editor = await markdownEditor();
      paste(editor, { 'text/html': '<p><b>rich</b></p>', 'text/plain': '**plain**' });
      expect(html(editor)).toBe('<p><strong>rich</strong></p>');
    });

    it('inserts raw text in a code block', async () => {
      const editor = await markdownEditor();
      await type('```{Enter}');
      paste(editor, { 'text/plain': '# not a heading\n**not bold**', 'text/html': '<h1>rich</h1>' });
      expect(html(editor)).toBe('<pre><code># not a heading\n**not bold**</code></pre>');
      expect(editor.value).toBe('```\n# not a heading\n**not bold**\n```');
    });

    it('turns the selected text into a link when a URL is pasted over it', async () => {
      const editor = await markdownEditor('some text here');
      await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}');
      paste(editor, { 'text/plain': 'https://example.com/page' });
      expect(html(editor)).toBe('<p>some text <a href="https://example.com/page">here</a></p>');
      expect(editor.value).toBe('some text [here](https://example.com/page)');
    });

    it('does not make a link of a URL that is not safe, nor without a selection', async () => {
      const unsafe = await markdownEditor('some text');
      await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
      paste(unsafe, { 'text/plain': 'javascript:alert(1)' });
      expect(content(unsafe).querySelector('a')).toBeNull();

      const none = await markdownEditor('x');
      await type(' ');
      paste(none, { 'text/plain': 'https://example.com' });
      expect(content(none).querySelector('a')).toBeNull();
      expect(none.value).toBe('x https://example.com');
    });
  });

  describe('soft line breaks', () => {
    /** An editor on a value of several lines, focused at its start. */
    const linesEditor = async (value: string) => {
      const editor = await markdownEditor();
      editor.value = value;
      await editor.setFocus({ at: 'start' });
      await nextFrame();
      return editor;
    };

    /** Copies everything, as the browser does, and returns what the clipboard got. */
    const copyAll = async (editor: Editor) => {
      await editor.runCommand('select-all');
      const clipboardData = new DataTransfer();
      content(editor).dispatchEvent(clipboardEvent('copy', clipboardData));
      return { text: clipboardData.getData('text/plain'), html: clipboardData.getData('text/html') };
    };

    it('shows each line on its own line, with a faint mark only where the text can be edited', async () => {
      // The mark is part of the theme of the package.
      const theme = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/dist/css/k-meleon.css' });
      onTestFinished(() => theme.remove());
      await new Promise((resolve, reject) => {
        theme.onload = resolve;
        theme.onerror = reject;
        document.head.appendChild(theme);
      });
      const editor = await linesEditor('one\ntwo');
      const paragraph = content(editor).querySelector('p') as HTMLElement;
      expect(paragraph.getBoundingClientRect().height).toBeGreaterThanOrEqual(2 * parseFloat(getComputedStyle(paragraph).lineHeight) - 1);
      const mark = () => getComputedStyle(content(editor).querySelector('.km-soft-break') as Element, '::before').content;
      expect(mark()).toContain('\u21B5');
      editor.readonly = true;
      await vi.waitFor(() => expect(mark()).toBe('none'));
    });

    it('keeps the lines while typing at their ends, and through undo', async () => {
      const editor = await linesEditor('one\ntwo\nthree');
      await type('{End}X{ArrowDown}{End}Y');
      expect(editor.value).toBe('oneX\ntwoY\nthree');
      await type('{ArrowDown}{Home}Z');
      expect(editor.value).toBe('oneX\ntwoY\nZthree');
      await editor.runCommand('undo');
      await editor.runCommand('undo');
      await editor.runCommand('undo');
      expect(editor.value).toBe('one\ntwo\nthree');
    });

    it('splits the paragraph at the line end on Enter, and joins two lines on Backspace', async () => {
      const split = await linesEditor('one\ntwo');
      await type('{End}{Enter}');
      expect(split.value).toBe('one\n\ntwo');

      const joined = await linesEditor('one\ntwo');
      await type('{ArrowDown}{Home}{Backspace}');
      expect(joined.value).toBe('onetwo');
    });

    it('copies a space in HTML and a line end in plain text, and pastes its own HTML back with the soft break', async () => {
      const editor = await linesEditor('one\ntwo');
      const copied = await copyAll(editor);
      expect(copied.text).toBe('one\ntwo');
      const parsed = new DOMParser().parseFromString(copied.html, 'text/html');
      expect(parsed.body.textContent).toBe('one two');
      expect(parsed.body.querySelector('br')).toBeNull();

      const target = await markdownEditor();
      paste(target, { 'text/html': copied.html, 'text/plain': copied.text });
      expect(target.value).toBe('one\ntwo');
    });
  });

  describe('loose lists', () => {
    it('stay loose with a new item, show their items apart, and keep it through copy and paste', async () => {
      const editor = await markdownEditor();
      editor.value = '- one\n\n- two';
      await editor.setFocus({ at: 'end' });
      await nextFrame();
      expect(content(editor).querySelector('ul')?.hasAttribute('data-km-loose')).toBe(true);
      await type('{Enter}three');
      expect(editor.value).toBe('- one\n\n- two\n\n- three');

      await editor.runCommand('select-all');
      const clipboardData = new DataTransfer();
      content(editor).dispatchEvent(clipboardEvent('copy', clipboardData));
      const target = await markdownEditor();
      paste(target, { 'text/html': clipboardData.getData('text/html') });
      expect(target.value).toBe('- one\n\n- two\n\n- three');
    });
  });

  describe('task lists', () => {
    const boxes = (editor: Element) => Array.from(content(editor).querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    const checked = (editor: Element) => boxes(editor).map(box => box.checked);
    /** An editor on a value, with the caret at the end. */
    const taskEditor = async (value: string): Promise<Editor> => {
      const editor = await markdownEditor();
      editor.value = value;
      await nextFrame();
      await editor.setFocus({ at: 'end' });
      await nextFrame();
      return editor;
    };

    it('are made by typing, and Enter makes a new unchecked task', async () => {
      const editor = await markdownEditor();
      await type('- [[ ] one');
      expect(editor.value).toBe('- [ ] one');
      expect(checked(editor)).toEqual([false]);
      await type('{Enter}two');
      expect(editor.value).toBe('- [ ] one\n- [ ] two');
      await type('{Enter}{Enter}after');
      expect(editor.value).toBe('- [ ] one\n- [ ] two\n\nafter');

      const done = await markdownEditor();
      await type('1. [[x] done{Enter}next');
      expect(done.value).toBe('1. [x] done\n2. [ ] next');
      expect(checked(done)).toEqual([true, false]);
    });

    it('show a checkbox before the text of the item, in place of the bullet', async () => {
      const editor = await taskEditor('- [ ] one\n- [x] two\n- three');
      expect(checked(editor)).toEqual([false, true]);
      const [box] = boxes(editor);
      const item = box.closest('li') as HTMLElement;
      const text = item.querySelector('p') as HTMLElement;
      const at = box.getBoundingClientRect();
      const line = text.getBoundingClientRect();
      expect(at.right).toBeLessThanOrEqual(line.left);
      expect(at.top).toBeGreaterThanOrEqual(line.top - 1);
      expect(at.bottom).toBeLessThanOrEqual(line.bottom + 1);
      expect(getComputedStyle(item).listStyleType).toBe('none');
      expect(getComputedStyle(content(editor).querySelector('li:last-child') as HTMLElement).listStyleType).toBe('disc');
    });

    it('are checked and unchecked by a click, as one undo step, the caret staying where it is', async () => {
      const editor = await taskEditor('- [ ] one\n- [ ] two');
      const inputs = vi.fn();
      editor.addEventListener('kmInput', inputs);
      await userEvent.click(boxes(editor)[0]);
      expect(editor.value).toBe('- [x] one\n- [ ] two');
      expect(checked(editor)).toEqual([true, false]);
      expect(inputs).toHaveBeenCalledTimes(1);
      // The focus and the caret stayed: what is typed goes where it was.
      await type('!');
      expect(editor.value).toBe('- [x] one\n- [ ] two!');
      await type('{Control>}z{/Control}');
      expect(editor.value).toBe('- [x] one\n- [ ] two');
      await type('{Control>}z{/Control}');
      expect(editor.value).toBe('- [ ] one\n- [ ] two');
      expect(checked(editor)).toEqual([false, false]);
      await editor.runCommand('redo');
      expect(checked(editor)).toEqual([true, false]);
    });

    it('commit a change made without the focus at once', async () => {
      const editor = await mount<Editor>('<km-editor type="markdown" value="- [ ] one"></km-editor>');
      await vi.waitFor(() => expect(boxes(editor)).toHaveLength(1));
      const changes = vi.fn();
      editor.addEventListener('kmChange', changes);
      await userEvent.click(boxes(editor)[0]);
      expect(editor.value).toBe('- [x] one');
      expect(changes).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(document.body);
    });

    it('take the keyboard: check the task at the caret, make an item a task or a plain item, Space on the checkbox', async () => {
      const editor = await taskEditor('- one\n- [ ] two');
      await type('{Control>}{Alt>}{Enter}{/Alt}{/Control}');
      expect(editor.value).toBe('- one\n- [x] two');
      await type('{Control>}{Shift>}9{/Shift}{/Control}');
      expect(editor.value).toBe('- one\n- two');
      await type('{Control>}{Shift>}9{/Shift}{/Control}');
      expect(editor.value).toBe('- one\n- [ ] two');
      boxes(editor)[0].focus();
      await userEvent.keyboard(' ');
      expect(editor.value).toBe('- one\n- [x] two');
      expect(document.activeElement).toBe(boxes(editor)[0]);
    });

    it('are made of a plain paragraph by the shortcut and the block type menu', async () => {
      const editor = await taskEditor('one');
      await type('{Control>}{Shift>}9{/Shift}{/Control}');
      expect(editor.value).toBe('- [ ] one');
      expect(checked(editor)).toEqual([false]);
      // The caret stayed in the text.
      await type('!');
      expect(editor.value).toBe('- [ ] one!');

      const other = await taskEditor('two');
      expect(await other.runCommand('task-list-item')).toBe(true);
      expect(other.value).toBe('- [ ] two');
    });

    it('are checkboxes to assistive technologies, named by the labels', async () => {
      const editor = await taskEditor('- [x] one');
      expect(boxes(editor)[0].type).toBe('checkbox');
      expect(boxes(editor)[0].getAttribute('aria-label')).toBe('Completed, one');
      expect(boxes(editor)[0].checked).toBe(true);
      if (hasAccessibilityTree) {
        const node = await accessibleNode('input[type=checkbox]');
        expect(node?.role).toBe('checkbox');
        expect(node?.name).toBe('Completed, one');
        expect(String(node?.properties.checked)).toBe('true');
      }
      editor.labels = { taskCompleted: 'Terminée' };
      await vi.waitFor(() => expect(boxes(editor)[0].getAttribute('aria-label')).toBe('Terminée, one'));
    });

    it('are told apart by the first words of their items, kept up to date', async () => {
      const names = (editor: Element) => boxes(editor).map(box => box.getAttribute('aria-label'));
      const editor = await taskEditor('- [ ] **buy** milk\n- [ ] one two three four five six\n  seven eight nine\n- [ ] ');
      expect(names(editor)).toEqual(['Completed, buy milk', 'Completed, one two three four five six seven eight', 'Completed']);
      await type('call');
      expect(names(editor)[2]).toBe('Completed, call');
    });

    it.each(['readonly', 'disabled'] as const)('are not checked in a %s editor', async state => {
      const editor = await taskEditor('- [ ] one');
      editor[state] = true;
      await vi.waitFor(() => expect(boxes(editor)[0].disabled).toBe(true));
      boxes(editor)[0].click();
      await userEvent.click(boxes(editor)[0], { force: true });
      expect(editor.value).toBe('- [ ] one');
      expect(checked(editor)).toEqual([false]);
      editor[state] = false;
      await vi.waitFor(() => expect(boxes(editor)[0].disabled).toBe(false));
      await userEvent.click(boxes(editor)[0]);
      expect(editor.value).toBe('- [x] one');
    });

    it('are copied as GFM renders them in HTML and as Markdown in plain text, and pasted back', async () => {
      const value = '- [ ] one\n- [x] two\n- three';
      const editor = await taskEditor(value);
      await editor.runCommand('select-all');
      const clipboardData = new DataTransfer();
      content(editor).dispatchEvent(clipboardEvent('copy', clipboardData));
      const copied = clipboardData.getData('text/html');
      expect(clipboardData.getData('text/plain')).toBe(value);
      const items = Array.from(new DOMParser().parseFromString(copied, 'text/html').querySelectorAll('li'));
      const attributes = items.map(item => Array.from(item.firstElementChild?.attributes ?? [], attribute => attribute.name).sort());
      expect(items.map(item => item.firstElementChild?.localName)).toEqual(['input', 'input', 'p']);
      expect(attributes).toEqual([['disabled', 'type'], ['checked', 'disabled', 'type'], []]);
      expect(copied).not.toContain('<div');

      const target = await markdownEditor();
      paste(target, { 'text/html': copied, 'text/plain': value });
      expect(target.value).toBe(value);

      const text = await markdownEditor();
      paste(text, { 'text/plain': value });
      expect(text.value).toBe(value);
    });

    it('are read from the HTML of a GFM rendering, tight or loose', async () => {
      const editor = await markdownEditor();
      paste(editor, {
        'text/html':
          '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled="" checked=""> done</li><li class="task-list-item"><p><input type="checkbox" disabled=""> open</p></li><li><input type="text" value="x"> plain</li></ul>',
      });
      expect(editor.value).toBe('- [x] done\n- [ ] open\n- plain');
    });
  });

  // KM-37: `language` takes the first word of a fence's info string, `info` what follows it, which is not shown.
  describe('the info string of a code block', () => {
    /** The text, class names and attribute names of what the editor shows. */
    const shown = (editor: Element) => ({
      text: content(editor).textContent,
      classes: Array.from(content(editor).querySelectorAll('pre, pre *'), element => element.getAttribute('class')).filter(Boolean),
      titled: content(editor).querySelectorAll('[title]').length,
    });

    it('is kept through an edit, and is neither text, class nor title of the rich view', async () => {
      const editor = await markdownEditor();
      await editor.setValue('```js title="a"\nlet x;\n```\n\ntext');
      await editor.setFocus({ at: 'end' });
      await nextFrame();
      await type(' more');
      expect(editor.value).toBe('```js title="a"\nlet x;\n```\n\ntext more');
      expect(shown(editor)).toEqual({ text: 'let x;text more', classes: ['language-js'], titled: 0 });
      expect(content(editor).querySelector('pre')?.getAttribute('data-km-info')).toBe('title="a"');
    });

    it('is kept by a copy and a paste of the code block, between editors', async () => {
      const source = await markdownEditor();
      await source.setValue('```js title="a" {1,3}\nlet x;\n```');
      await source.setFocus({ at: 'end' });
      await source.exec('select-all');
      await nextFrame();
      const data = new DataTransfer();
      content(source).dispatchEvent(clipboardEvent('copy', data));
      const copied = new DOMParser().parseFromString(data.getData('text/html'), 'text/html').body;
      expect(copied.querySelector('pre')?.getAttribute('data-km-info')).toBe('title="a" {1,3}');
      expect(copied.querySelector('pre > code')?.className).toBe('language-js');
      const target = await markdownEditor();
      paste(target, { 'text/html': data.getData('text/html'), 'text/plain': data.getData('text/plain') });
      await vi.waitFor(() => expect(target.value).toBe('```js title="a" {1,3}\nlet x;\n```'));
    });

    // Pasted HTML may carry the data attribute or a slice with the attribute: it is only ever a line of the fence.
    it.each([
      ['a data attribute', '<pre data-km-info="a&#10;```&#10;# b"><code class="language-js">t</code></pre>', '~~~js a ``` # b\nt\n~~~'],
      ['a data attribute too long', `<pre data-km-info="${'a'.repeat(1025)}"><code class="language-js">t</code></pre>`, '```js\nt\n```'],
      ['a slice', `<p data-pm-slice='0 0 ["blockquote",null,"codeBlock",{"language":"js","info":"a\\nb"}]'>t</p>`, 't'],
    ])('takes one bounded line from %s of pasted HTML', async (_name, pasted, value) => {
      const editor = await markdownEditor();
      paste(editor, { 'text/html': pasted });
      await vi.waitFor(() => expect(editor.value).toContain('t'));
      expect(editor.value.replace(/^> /gm, '')).toBe(value);
      expect(content(editor).querySelector('[class]:not(code, br, p, pre)')).toBeNull();
    });
  });
});
