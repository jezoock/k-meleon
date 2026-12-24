import { DOMSerializer } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import type { KmDocument, TextType } from '../core';
import { writeValue } from '../core/format';
import { html } from '../types/html';
import { markdown } from '../types/markdown';
import { EditorEngine } from './editor';
import { compileSchema } from './schema';

// Attributes of `format: 'token'` (KM-12): the language of a code block is put in a class, so it is one token however it
// enters: a document, a command, an operation or a value. What a paste or a drop brings is tested in a browser
// (src/types/html/html.browser.ts).

const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;
const code = (language?: unknown) => ({
  type: 'codeBlock',
  ...(language === undefined ? {} : { attrs: { language } }),
  content: [{ type: 'text', text: 't' }],
});

/** A type whose `codeBlock.language` does not say it is a token: it is one all the same. */
const silent: TextType = {
  ...markdown,
  schema: {
    ...markdown.schema,
    blocks: { ...markdown.schema.blocks, codeBlock: { code: true, attrs: { language: { type: 'string', default: null }, info: { type: 'string', default: null } } } },
  },
};

const create = (textType: TextType, losses: string[] = []) =>
  new EditorEngine({
    textType,
    value: '',
    onContentDropped: dropped => losses.push(...dropped.map(loss => `${loss.kind} ${loss.name}`)),
  });

/** The classes of the code elements that a document renders as. */
const rendered = (textType: TextType, document: KmDocument) => {
  const schema = compileSchema(textType);
  const element = (globalThis.document as Document).createElement('div');
  element.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodeFromJSON(document).content, { document: globalThis.document }));
  return Array.from(element.querySelectorAll('code'), node => node.getAttribute('class'));
};

/** A code block as the editor gives it: Markdown has `info` too. */
const fitted = (language: string | null, extra: object) => ({ ...code(), attrs: { language, ...extra } });

describe.each([
  ['html', html, '<pre><code class="language-x">t</code></pre>', {}],
  ['markdown', markdown, '```x\nt\n```', { info: null }],
  ['a type that does not say so', silent, '```x\nt\n```', { info: null }],
])('the language of a code block in %s', (_name, type, value, extra) => {
  it('is cut to its first token in a document given to the editor, and the loss is reported', () => {
    const losses: string[] = [];
    const engine = create(type, losses);
    engine.setDocument(doc(code('x card modal-overlay')));
    expect(engine.getDocument()).toEqual(doc(fitted('x', extra)));
    expect(engine.getValue()).toBe(value);
    expect(rendered(type, engine.getDocument())).toEqual(['language-x']);
    expect(losses).toEqual(['attr codeBlock.language']);
    expect(engine.writeDocument(doc(code('x y')))).toBe(value);
    expect(new EditorEngine({ textType: type, document: doc(code('x y')) }).getValue()).toBe(value);
  });

  it('takes its default where it has no token', () => {
    for (const language of ['', '  ', '{}', '"<>', 5, ['x'], { a: 1 }]) {
      const engine = create(type);
      engine.setDocument(doc(code(language)));
      expect(engine.getDocument(), JSON.stringify(language)).toEqual(doc(fitted(null, extra)));
      expect(rendered(type, engine.getDocument())).toEqual([null]);
    }
  });

  it('is one token when a value is written from a document given', () => {
    expect(writeValue(type, doc(code('x card modal-overlay')))).toBe(value);
  });

  it('is not taken from a command or an operation that gives more than a token', () => {
    const engine = create(type);
    engine.setDocument(doc(code('js')));
    expect(engine.apply([{ op: 'setAttrs', attrs: { language: 'x card' } }])).toBe(false);
    expect(engine.apply([{ op: 'setBlock', block: 'codeBlock', attrs: { language: 'x card' } }])).toBe(false);
    expect(engine.apply([{ op: 'insertNode', node: code('x card') as never }])).toBe(false);
    expect(engine.getDocument()).toEqual(doc(fitted('js', extra)));
    expect(engine.apply([{ op: 'setAttrs', attrs: { language: 'c++' } }])).toBe(true);
  });
});

describe('the language of a code block in a value', () => {
  it.each([
    ['<pre><code class="language-x card modal-overlay">t</code></pre>', '<pre><code class="language-x">t</code></pre>'],
    ['<pre><code class="language-{.r}">t</code></pre>', '<pre><code class="language-.r">t</code></pre>'],
    ['<pre><code class="language-&quot;&gt;">t</code></pre>', '<pre><code>t</code></pre>'],
    ['<pre><code class="language-">t</code></pre>', '<pre><code>t</code></pre>'],
  ])('is one token in HTML: %s', (source, written) => {
    const engine = create(html);
    engine.setValue(source);
    engine.setDocument(engine.getDocument());
    expect(engine.getValue()).toBe(written);
  });

  it('is one token in the info string of a Markdown fence', () => {
    const engine = create(markdown);
    engine.setValue('```x card modal-overlay\nt\n```');
    expect(engine.getDocument()).toEqual(doc(fitted('x', { info: 'card modal-overlay' })));
  });
});

describe('the start of an ordered list', () => {
  const list = (start: number) => ({
    type: 'orderedList',
    attrs: { start },
    content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }],
  });

  it.each([
    [1e300, '<ol start="999999999">'],
    [-3, '<ol start="0">'],
    [2.5, '<ol start="2">'],
    [1.5, '<ol>'],
  ])('%s is written in HTML as the rich view shows it', (start, tag) => {
    const engine = create(html);
    engine.setDocument(doc(list(start)));
    expect(engine.getValue()).toBe(`${tag}\n<li><p>a</p></li>\n</ol>`);
  });
});

// The rest of a fence's info string (`format: 'line'`, KM-37): one line of at most 1,024 characters however it enters, and
// nowhere in the rendering but a data attribute. What a paste brings is tested in a browser (km-editor.markdown.browser.ts).
describe('the info string of a code block', () => {
  const block = (info?: unknown, language: string | null = 'js') => ({ type: 'codeBlock', attrs: { language, ...(info === undefined ? {} : { info }) }, content: code().content });

  it('is made one line in a document given to the editor, and the loss is reported', () => {
    const losses: string[] = [];
    const engine = create(markdown, losses);
    engine.setDocument(doc(block(' a\n```\n<img onerror=x>\u0000 ')));
    expect(engine.getDocument()).toEqual(doc(block('a ``` <img onerror=x>')));
    expect(engine.getValue()).toBe('~~~js a ``` <img onerror=x>\nt\n~~~');
    expect(losses).toEqual(['attr codeBlock.info']);
  });

  it('takes its default where it is not a string, empty or too long', () => {
    for (const info of ['', ' \n ', '\u0001', 5, ['x'], { a: 1 }, 'a'.repeat(1025)]) {
      const engine = create(markdown);
      engine.setDocument(doc(block(info)));
      expect(engine.getDocument(), JSON.stringify(info)).toEqual(doc(block(null)));
      // A writer makes a number a string, as for every string attribute.
      if (typeof info === 'string') expect(writeValue(markdown, doc(block(info)))).toBe('```js\nt\n```');
    }
  });

  it('is not taken from a command or an operation that does not give one line', () => {
    const engine = create(markdown);
    engine.setDocument(doc(block('title="a"')));
    for (const info of ['a\nb', ' a', '', 'a'.repeat(1025)]) expect(engine.apply([{ op: 'setAttrs', attrs: { info } }]), JSON.stringify(info)).toBe(false);
    expect(engine.getDocument()).toEqual(doc(block('title="a"')));
    expect(engine.apply([{ op: 'setAttrs', attrs: { info: 'title="b"' } }])).toBe(true);
    expect(engine.getValue()).toBe('```js title="b"\nt\n```');
  });

  it('renders as a data attribute only: no class, style, other attribute or text', () => {
    const info = '" class="evil" style="x" onclick="y"><script>z</script>';
    const schema = compileSchema(markdown);
    const element = document.createElement('div');
    element.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodeFromJSON(doc(block(info))).content, { document }));
    const pre = element.querySelector('pre') as HTMLElement;
    expect(Array.from(element.querySelectorAll('*'), node => [node.localName, ...Array.from(node.attributes, attribute => attribute.name)])).toEqual([
      ['pre', 'data-km-info'],
      ['code', 'class'],
    ]);
    expect(pre.getAttribute('data-km-info')).toBe(info);
    expect(pre.textContent).toBe('t');
  });
});
