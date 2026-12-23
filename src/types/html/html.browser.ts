import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { PWNED, XSS_CORPUS, domViolations, fuzzCases, resolvesSafely, violations } from '../../../test/helpers/html-safety';
import { clipboardEvent, mount, nextFrame } from '../../../test/helpers/browser';
import { readValue, writeValue } from '../../core/format';
import { html } from './index';

// The HTML type in a browser (KM-12): read with the platform's parser, and nothing that a value or a paste holds ever runs in
// the page or appears in the editor.

const normalize = (value: string) => writeValue(html, readValue(html, value));
const parse = (value: string) => new DOMParser().parseFromString(`<!DOCTYPE html><body>${value}`, 'text/html').body;

/** Whether a payload ran. */
const pwned = () => (window as unknown as Record<string, unknown>)[PWNED];

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

const editorOf = async (value = '', attributes = ''): Promise<HTMLKmEditorElement> => {
  const editor = await mount<HTMLKmEditorElement>(`<km-editor type="html" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--html')).toBe(true));
  await editor.setValue(value);
  return editor;
};

const paste = (editor: Element, data: Record<string, string>) => {
  const clipboardData = new DataTransfer();
  Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  content(editor).dispatchEvent(clipboardEvent('paste', clipboardData));
};

/** Waits for the images of an element to have loaded or failed: when a handler of theirs would have run. */
const imagesSettled = async (element: Element) => {
  await Promise.all(
    Array.from(element.querySelectorAll('img'), image =>
      image.complete ? undefined : new Promise<void>(resolve => ['load', 'error'].forEach(type => image.addEventListener(type, () => resolve(), { once: true }))),
    ),
  );
  await nextFrame();
};

/** What the rich view may never hold: elements that run or load, event handlers, styles, unsafe URLs. */
const forbidden = (editor: Element): string[] => {
  const root = content(editor);
  const problems = Array.from(
    root.querySelectorAll('script, style, iframe, frame, object, embed, applet, template, noscript, svg, math, form, button, textarea, select, link, meta, base, title'),
    element => element.localName,
  );
  for (const element of Array.from(root.querySelectorAll('*'))) {
    if (element.localName === 'input' && element.getAttribute('type') !== 'checkbox') problems.push('input');
    for (const { name, value } of Array.from(element.attributes)) {
      if (name.startsWith('on') || ['style', 'srcdoc', 'srcset', 'formaction', 'xlink:href'].includes(name)) problems.push(`${element.localName}[${name}]`);
      if ((name === 'href' || name === 'src') && !resolvesSafely(value)) problems.push(`${element.localName}[${name}="${value}"]`);
    }
  }
  return problems;
};

describe('the HTML type, read with the DOMParser of the browser', () => {
  it('writes nothing but what it allows of the attacks, and keeps their text', () => {
    for (const { html: source, keeps = [], drops = [] } of XSS_CORPUS) {
      const written = normalize(source);
      const body = parse(written);
      expect(domViolations(body), JSON.stringify(source)).toEqual([]);
      expect(violations(written), JSON.stringify(source)).toEqual([]);
      for (const kept of keeps) expect(body.textContent, JSON.stringify(source)).toContain(kept);
      for (const dropped of drops) expect(body.textContent, JSON.stringify(source)).not.toContain(dropped);
      expect(normalize(written), JSON.stringify(source)).toBe(written);
    }
  });

  it('writes nothing but what it allows of random hostile HTML, and reads what it wrote as itself', () => {
    for (const source of fuzzCases(56, 3000)) {
      const written = normalize(source);
      expect(domViolations(parse(written)), JSON.stringify(source)).toEqual([]);
      const again = normalize(written);
      expect(domViolations(parse(again)), JSON.stringify(source)).toEqual([]);
      expect(normalize(again), JSON.stringify(source)).toBe(again);
    }
  }, 60_000);

  it('ends a script where the parser of the engine does', () => {
    const domParser = globalThis.DOMParser;
    const tokens = ['<script>', '</script>', '<!--', '-->', '<!-->', '<script ', '</scripts>', '>', '-', '!', 'a', '<p>'];
    let seed = 5;
    const next = () => (seed = (seed * 48271) % 2147483647);
    const sources = Array.from({ length: 3000 }, () => `a${Array.from({ length: next() % 12 }, () => tokens[next() % tokens.length]).join('')}`);
    const withBrowser = sources.map(source => readValue(html, source));
    try {
      (globalThis as { DOMParser?: unknown }).DOMParser = undefined;
      sources.forEach((source, index) => expect(readValue(html, source), JSON.stringify(source)).toEqual(withBrowser[index]));
    } finally {
      globalThis.DOMParser = domParser;
    }
  });

  it('writes what the parser of the engine reads as the browser does', () => {
    const domParser = globalThis.DOMParser;
    const written = [...XSS_CORPUS.map(vector => vector.html), ...fuzzCases(78, 500)].map(normalize);
    const withBrowser = written.map(value => readValue(html, value));
    try {
      (globalThis as { DOMParser?: unknown }).DOMParser = undefined;
      written.forEach((value, index) => expect(readValue(html, value), JSON.stringify(value)).toEqual(withBrowser[index]));
    } finally {
      globalThis.DOMParser = domParser;
    }
  });
});

describe('the HTML type in the editor', () => {
  it('has a probe that sees a payload that runs', async () => {
    const image = document.createElement('img');
    image.setAttribute('onerror', `window.${PWNED}=1`);
    image.src = 'data:image/png;base64,AA';
    document.body.appendChild(image);
    await vi.waitFor(() => expect(pwned()).toBe(1));
    delete (window as unknown as Record<string, unknown>)[PWNED];
  });

  it('runs nothing and shows nothing forbidden when the attacks are pasted as HTML', async () => {
    const editor = await editorOf();
    for (const { html: source, keeps = [], drops = [] } of XSS_CORPUS) {
      await editor.setValue('');
      await editor.setFocus({ at: 'end' });
      paste(editor, { 'text/html': source, 'text/plain': 'plain' });
      await imagesSettled(content(editor));
      expect(forbidden(editor), JSON.stringify(source)).toEqual([]);
      expect(violations(editor.value), JSON.stringify(source)).toEqual([]);
      for (const kept of keeps) expect(content(editor).textContent, JSON.stringify(source)).toContain(kept.trim());
      for (const dropped of drops) expect(content(editor).textContent, JSON.stringify(source)).not.toContain(dropped);
    }
    // All at once, so that every image stays in the page.
    await editor.setValue('');
    paste(editor, { 'text/html': XSS_CORPUS.map(vector => vector.html).join('<p>next</p>') });
    await imagesSettled(content(editor));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(forbidden(editor)).toEqual([]);
    expect(pwned()).toBeUndefined();
  }, 60_000);

  it('runs nothing and shows nothing forbidden for the attacks as a value, in the source view and back', async () => {
    const editor = await editorOf();
    const all = XSS_CORPUS.map(vector => vector.html).join('\n');
    await editor.setValue(all);
    await imagesSettled(content(editor));
    expect(forbidden(editor)).toEqual([]);

    // The source view shows the value as text.
    editor.mode = 'source';
    await vi.waitFor(() => expect(editor.querySelector('.km-editor__source')).not.toBeNull());
    expect(editor.querySelector('.km-editor__source img, .km-editor__source a, .km-editor__source p')).toBeNull();
    await editor.setValue(all);
    editor.mode = 'rich';
    await vi.waitFor(() => expect(editor.querySelector('.km-editor__source')).toBeNull());
    await imagesSettled(content(editor));
    expect(forbidden(editor)).toEqual([]);
    expect(pwned()).toBeUndefined();
  }, 30_000);

  it('runs nothing when HTML is dropped on it', async () => {
    const editor = await editorOf('<p>here</p>');
    const box = content(editor).querySelector('p')?.getBoundingClientRect() as DOMRect;
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/html', `<p>dropped<img src=x onerror="window.${PWNED}=1"><a href="javascript:window.${PWNED}=1">link</a></p><script>window.${PWNED}=1</script>`);
    content(editor).dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true, clientX: box.left + 2, clientY: box.top + box.height / 2 }));
    await imagesSettled(content(editor));
    expect(editor.value).toContain('dropped');
    expect(forbidden(editor)).toEqual([]);
    expect(violations(editor.value)).toEqual([]);
    expect(pwned()).toBeUndefined();
  });

  // The language of a code block is a token (`format: 'token'`): it is written in a class. ProseMirror takes the attributes
  // of the wrappers of a slice from `data-pm-slice`, past the parse rules.
  it('takes no class but one language from a document, a paste or a drop', async () => {
    const classes = (editor: Element) => Array.from(content(editor).querySelectorAll('code, pre'), element => element.getAttribute('class'));
    const slice = (language: string) => `<span data-pm-slice='0 0 ["blockquote",null,"codeBlock",{"language":"${language}"}]'>t</span>`;
    const editor = await editorOf('<p>here</p>');

    await editor.setDocument({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: 'x card modal-overlay' }, content: [{ type: 'text', text: 't' }] }] });
    expect(classes(editor)).toEqual([null, 'language-x']);
    expect(editor.value).toBe('<pre><code class="language-x">t</code></pre>');
    await editor.setFocus({ at: 'end' });
    await editor.exec('select-all');
    const copied = new DataTransfer();
    content(editor).dispatchEvent(clipboardEvent('copy', copied));
    expect(copied.getData('text/html')).not.toContain('card');

    for (const enter of ['paste', 'drop'] as const) {
      await editor.setValue('<p>here</p>');
      await editor.setFocus({ at: 'end' });
      const data = { 'text/html': slice('q km-evil'), 'text/plain': 't' };
      if (enter === 'paste') paste(editor, data);
      else {
        const box = content(editor).querySelector('p')?.getBoundingClientRect() as DOMRect;
        const dataTransfer = new DataTransfer();
        Object.entries(data).forEach(([format, value]) => dataTransfer.setData(format, value));
        content(editor).dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true, clientX: box.left + 2, clientY: box.top + box.height / 2 }));
      }
      await nextFrame();
      expect(content(editor).textContent, enter).toContain('t');
      expect(content(editor).innerHTML, enter).not.toContain('km-evil');
      expect(editor.value, enter).not.toContain('km-evil');
      // Neither does the document hold it: it is not only hidden where it is rendered and written.
      expect(JSON.stringify(await editor.getDocument()), enter).not.toContain('km-evil');
    }

    // A slice whose language is one token keeps it.
    await editor.setValue('');
    await editor.setFocus({ at: 'end' });
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/html', slice('js'));
    content(editor).dispatchEvent(
      new DragEvent('drop', {
        dataTransfer,
        bubbles: true,
        cancelable: true,
        clientX: content(editor).getBoundingClientRect().left + 5,
        clientY: content(editor).getBoundingClientRect().top + 5,
      }),
    );
    await vi.waitFor(() => expect(editor.value).toContain('<code class="language-js">'));
  });

  it('reads pasted HTML with its syntax, the styles of word processors as marks', async () => {
    const editor = await editorOf();
    await editor.setFocus({ at: 'end' });
    paste(editor, {
      'text/html':
        '<b style="font-weight:normal"><p><span style="font-weight:700">bold</span> <span style="font-style:italic">italic</span> <span style="text-decoration:underline">under</span></p></b>' +
        '<ul><li><input type="checkbox" checked> task</li></ul>',
    });
    expect(editor.value).toBe('<p><strong>bold</strong> <em>italic</em> <u>under</u></p>\n<ul>\n<li><p><input type="checkbox" checked disabled> task</p></li>\n</ul>');
  });

  it('pastes plain text as text', async () => {
    const editor = await editorOf();
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/plain': '<b>not bold</b>' });
    expect(editor.value).toBe('<p>&lt;b&gt;not bold&lt;/b&gt;</p>');
  });

  it('checks a task with its checkbox, and underlines with Mod+U', async () => {
    const editor = await editorOf('<ul><li><input type="checkbox" disabled> task</li></ul>');
    const box = content(editor).querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLInputElement;
    box.click();
    await vi.waitFor(() => expect(editor.value).toBe('<ul>\n<li><p><input type="checkbox" checked disabled> task</p></li>\n</ul>'));
    await editor.setValue('<p>word</p>');
    await editor.setFocus({ at: 'end' });
    await editor.exec('select-all');
    await userEvent.keyboard('{ControlOrMeta>}u{/ControlOrMeta}');
    await vi.waitFor(() => expect(editor.value).toBe('<p><u>word</u></p>'));
  });
});
