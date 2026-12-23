import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XSS_CORPUS, fuzzCases, textOf, violations } from '../../../test/helpers/html-safety';
import { BUILT_IN_TYPES } from '../../built-in-types';
import { CORE_COMMAND_IDS, createTextTypeRegistry, defineTextType } from '../../core';
import type { KeyBinding, KmDocument, KmMark, KmNode, ToolbarItem } from '../../core';
import { checkSchema, checkSyntax, readValue, writeValue } from '../../core/format';
import { markdown } from '../markdown';
import { html } from './index';
import defaults from './index';

const read = (value: string) => readValue(html, value);
const write = (document: KmDocument) => writeValue(html, document);
const normalize = (value: string) => write(read(value));

const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;
const block = (type: string, content?: unknown[], attrs?: Record<string, unknown>) =>
  ({ type, ...(attrs ? { attrs } : {}), ...(content?.length ? { content } : {}) }) as unknown as KmNode;
const p = (...content: unknown[]) => block('paragraph', content);
const item = (checked: boolean | null, ...content: unknown[]) => block('listItem', content, { checked });
const t = (text: string, ...marks: (string | KmMark)[]) =>
  ({ type: 'text', text, ...(marks.length ? { marks: marks.map(mark => (typeof mark === 'string' ? { type: mark } : mark)) } : {}) }) as KmNode;
const link = (href: string, title: string | null = null): KmMark => ({ type: 'link', attrs: { href, title } });
const image = (src: string, alt: string | null = null, title: string | null = null) => ({ type: 'image', attrs: { src, alt, title } }) as KmNode;
const br = { type: 'hardBreak' } as KmNode;

/** Every feature, as written and as the document it is. */
const FEATURES: [string, string, KmDocument][] = [
  ['paragraphs', '<p>one</p>\n<p>two</p>', doc(p(t('one')), p(t('two')))],
  [
    'headings',
    [1, 2, 3, 4, 5, 6].map(level => `<h${level}>T${level}</h${level}>`).join('\n'),
    doc(...[1, 2, 3, 4, 5, 6].map(level => block('heading', [t(`T${level}`)], { level }))),
  ],
  ['a quote', '<blockquote><p>q</p></blockquote>', doc(block('blockquote', [p(t('q'))]))],
  [
    'lists',
    '<ul>\n<li><p>a</p></li>\n<li>\n<p>b</p>\n<ol start="3">\n<li><p>c</p></li>\n</ol>\n</li>\n</ul>',
    doc(block('bulletList', [item(null, p(t('a'))), item(null, p(t('b')), block('orderedList', [item(null, p(t('c')))], { start: 3 }))])),
  ],
  ['a list from 0', '<ol start="0">\n<li><p>z</p></li>\n</ol>', doc(block('orderedList', [item(null, p(t('z')))], { start: 0 }))],
  [
    'tasks',
    '<ul>\n<li><p><input type="checkbox" checked disabled> done</p></li>\n<li>\n<p><input type="checkbox" disabled> todo</p>\n<p>more</p>\n</li>\n<li><p><input type="checkbox" disabled></p></li>\n<li><input type="checkbox" disabled><h2>title</h2></li>\n</ul>',
    doc(block('bulletList', [item(true, p(t('done'))), item(false, p(t('todo')), p(t('more'))), item(false, p()), item(false, block('heading', [t('title')], { level: 2 }))])),
  ],
  ['code', '<pre><code class="language-js">a &lt; b &amp;&amp;\n  c</code></pre>', doc(block('codeBlock', [t('a < b &&\n  c')], { language: 'js' }))],
  ['code that starts with a line end', '<pre><code>\n\nx</code></pre>', doc(block('codeBlock', [t('\n\nx')], { language: null }))],
  ['a horizontal rule', '<p>a</p>\n<hr>\n<p>b</p>', doc(p(t('a')), block('horizontalRule'), p(t('b')))],
  [
    'marks',
    '<p><strong>b</strong> <em>i</em> <u>u</u> <s>s</s> <code>c</code> <strong><em>bi</em></strong></p>',
    doc(p(t('b', 'bold'), t(' '), t('i', 'italic'), t(' '), t('u', 'underline'), t(' '), t('s', 'strike'), t(' '), t('c', 'code'), t(' '), t('bi', 'bold', 'italic'))),
  ],
  [
    'links',
    '<p><a href="https://e.invalid/?a=1&amp;b=2" title="The &quot;title&quot; &lt;x&gt;">a</a> <a href="mailto:a@b.c">m</a> <a href="#f">f</a></p>',
    doc(p(t('a', link('https://e.invalid/?a=1&b=2', 'The "title" <x>')), t(' '), t('m', link('mailto:a@b.c')), t(' '), t('f', link('#f')))),
  ],
  [
    'images',
    '<p><img src="a.png" alt="A" title="T"> <img src="b.png" alt=""> <a href="u"><img src="c.png"></a></p>',
    doc(p(image('a.png', 'A', 'T'), t(' '), image('b.png', ''), t(' '), { ...(image('c.png') as object), marks: [link('u')] } as KmNode)),
  ],
  ['line breaks', '<p>a<br>b<br></p>', doc(p(t('a'), br, t('b'), br))],
  ['empty blocks', '<p></p>\n<h1></h1>', doc(p(), block('heading', [], { level: 1 }))],
  ['text that looks like markup', '<p>&lt;script&gt; &amp;amp; a&gt;b</p>', doc(p(t('<script> &amp; a>b')))],
];

describe('the HTML type', () => {
  it('is a data module: exported by name and as the default, with its name and MIME type', () => {
    expect(defaults).toBe(html);
    expect(html).toMatchObject({ name: 'html', mimeType: 'text/html' });
    expect(JSON.parse(JSON.stringify(html))).toEqual(html);
  });

  it('has a valid definition, schema and syntax', () => {
    expect(() => checkSchema(html)).not.toThrow();
    expect(() => checkSyntax(html)).not.toThrow();
    expect(() => defineTextType(html)).not.toThrow();
  });

  it('is one of the built-in types, loaded on demand', async () => {
    const registry = createTextTypeRegistry();
    BUILT_IN_TYPES.forEach(([name, loader]) => registry.register(name, loader));
    expect(await registry.load('html')).toBe(html);
  });

  it('has the blocks, marks and atoms of the Markdown type (but the soft break), and underline', () => {
    const names = (specs: object | undefined) => Object.keys(specs ?? {}).sort();
    expect(names(html.schema.blocks)).toEqual(names(markdown.schema.blocks));
    expect(names(html.schema.marks)).toEqual([...names(markdown.schema.marks), 'underline'].sort());
    expect(names(html.schema.atoms)).toEqual(names(markdown.schema.atoms).filter(name => name !== 'softBreak'));
    expect((html.commands ?? []).map(command => command.id).sort()).toEqual([...(markdown.commands ?? []).map(command => command.id), 'underline'].sort());
    expect(html.keymap).toEqual({ ...markdown.keymap, 'Mod-u': 'underline' });
  });

  it('has a command for each toolbar button and key binding, and a label for each node', () => {
    const buttons = (items: readonly ToolbarItem[]): string[] => items.flatMap(entry => (entry === 'separator' ? [] : 'items' in entry ? buttons(entry.items) : [entry.command]));
    const known = new Set<string>([...(html.commands ?? []).map(command => command.id), ...CORE_COMMAND_IDS]);
    expect(buttons(html.toolbar ?? [])).toContain('underline');
    for (const command of buttons(html.toolbar ?? [])) expect(known.has(command), command).toBe(true);
    for (const binding of Object.values(html.keymap ?? {}) as KeyBinding[]) expect(known.has(typeof binding === 'string' ? binding : binding.command)).toBe(true);
    const labels: Record<string, string> = html.labels;
    for (const spec of [html.schema.blocks, html.schema.marks, html.schema.atoms])
      for (const [name, node] of Object.entries(spec)) expect(labels[(node as { label?: string }).label ?? name], name).toBeTruthy();
  });
});

describe('the check of what was written', () => {
  it.each([
    '<script>a</script>',
    '<p onclick="a">x</p>',
    '<a href="javascript:a">x</a>',
    '<a href="&#106;avascript:a">x</a>',
    '<img src="data:text/html,x">',
    '<div>x</div>',
    '<p><input type="text"></p>',
    '<p class="a">x</p>',
    '<p>a</p><!-- c -->',
  ])('refuses %s', value => expect(violations(value)).not.toEqual([]));
});

// Both parsers: the engine's own (Node, workers: no DOMParser) and a DOMParser (here the one of the simulated DOM; browsers
// have their own, html.browser.ts).
describe.each(['the parser of the engine', 'DOMParser'])('the HTML type, read with %s', parser => {
  beforeEach(() => {
    if (parser !== 'DOMParser') vi.stubGlobal('DOMParser', undefined);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it.each(FEATURES)('reads and writes %s', (_name, value, document) => {
    expect(read(value)).toEqual(document);
    expect(write(document)).toBe(value);
  });

  it('reads the other spellings', () => {
    expect(normalize('<p><b>b</b> <i>i</i> <del>d</del> <strike>s</strike></p>')).toBe('<p><strong>b</strong> <em>i</em> <s>d</s> <s>s</s></p>');
    expect(normalize('<UL><LI>a</LI></UL>')).toBe('<ul>\n<li><p>a</p></li>\n</ul>');
    expect(normalize('text <br/>more')).toBe('<p>text<br>more</p>');
  });

  it('reads task lists as GFM and GitHub render them', () => {
    for (const source of [
      '<ul><li><input disabled="" type="checkbox" checked=""> a</li></ul>',
      '<ul class="contains-task-list"><li class="task-list-item">\n<p><input type="CHECKBOX" checked disabled>a</p>\n</li></ul>',
    ])
      expect(read(source)).toEqual(doc(block('bulletList', [item(true, p(t('a')))])));
    // A checkbox that does not start the item, and an input of another type: no task, and no input.
    expect(normalize('<ul><li>a <input type="checkbox"></li></ul>')).toBe('<ul>\n<li><p>a</p></li>\n</ul>');
    expect(normalize('<ul><li><input type="radio" checked>a</li></ul>')).toBe('<ul>\n<li><p>a</p></li>\n</ul>');
  });

  it('keeps a list whose start is not a number, from 1', () => {
    expect(normalize('<ol start="abc"><li>a</li></ol>')).toBe('<ol>\n<li><p>a</p></li>\n</ol>');
  });

  it('unwraps containers it does not have, and keeps their content', () => {
    expect(normalize('<div><section><span style="color:red">a</span> <font face=x>b</font></section></div><center>c</center>')).toBe('<p>a b</p>\n<p>c</p>');
    expect(normalize('<table><tr><td>a</td><td>b</td></tr></table>')).toBe('<p>a</p>\n<p>b</p>');
    expect(normalize('<p><my-element>x</my-element><kbd>y</kbd></p>')).toBe('<p>xy</p>');
  });

  it('drops what is not content, with its content, in a code block too', () => {
    expect(normalize('<pre><code>a<script>b</script><style>c</style><!-- d -->e</code></pre>')).toBe('<pre><code>ae</code></pre>');
    expect(normalize('<pre>a<template>b</template>c</pre>')).toBe('<pre><code>ac</code></pre>');
  });

  // The script data states of HTML: where a script ends is not its first `</script>`.
  it.each([
    ['<script><!--<script></script><img src=x onerror=a()>--></script>t', '<p>t</p>'],
    ['<script><!--<SCRIPT ></script >a</script>t', '<p>t</p>'],
    ['<script><!--<script></script></script>t', '<p>t</p>'],
    ['<script><!--<script>--></script>t', '<p>t</p>'],
    ['<script><!--></script>t', '<p>t</p>'],
    ['<script><!--<script><!--></script>t', '<p>t</p>'],
    ['<script><!--</script>t', '<p>t</p>'],
    ['<script><!--<scripts></script>t', '<p>t</p>'],
    ['<script><script></script>t', '<p>t</p>'],
    ['<style><!--<style></style>t', '<p>t</p>'],
  ])('ends a script where a browser does: %s', (source, written) => {
    expect(normalize(source)).toBe(written);
  });

  it('keeps the text of a link with an unsafe URL, and the alt text of an image with one', () => {
    expect(read('<p><a href="javascript:x">text</a> <img src="data:image/png;base64,AA" alt="a cat"><img src="vbscript:x"></p>')).toEqual(doc(p(t('text'), t(' '), t('a cat'))));
  });

  it('writes a carriage return as a reference, so that it stays', () => {
    const value = write(doc(block('codeBlock', [t('a\rb')], { language: null }), p(t('x', link('u', 'a\rb')))));
    expect(value).toBe('<pre><code>a&#13;b</code></pre>\n<p><a href="u" title="a&#13;b">x</a></p>');
    expect(normalize(value)).toBe(value);
  });

  it.each(XSS_CORPUS.map(vector => [JSON.stringify(vector.html), vector] as const))('is safe with %s', (_name, { html: source, keeps = [], drops = [] }) => {
    const written = normalize(source);
    expect(violations(written), written).toEqual([]);
    const text = textOf(written);
    for (const kept of keeps) expect(text, written).toContain(kept);
    for (const dropped of drops) expect(text, written).not.toContain(dropped);
    // What was written reads as itself.
    expect(normalize(written)).toBe(written);
  });

  it('is safe with thousands of random pieces of hostile HTML, and writes what reads as itself', () => {
    for (const source of fuzzCases(12, 3000)) {
      const written = normalize(source);
      expect(violations(written), JSON.stringify(source)).toEqual([]);
      const again = normalize(written);
      expect(violations(again), JSON.stringify(source)).toEqual([]);
      expect(normalize(again), JSON.stringify(source)).toBe(again);
    }
  }, 60_000);
});
