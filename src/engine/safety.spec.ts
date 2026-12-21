import { describe, expect, it } from 'vitest';
import { DOMSerializer } from 'prosemirror-model';
import type { KmDocument, TextType } from '../core';
import { plain } from '../types/plain';
import { markdown } from '../types/markdown';
import { EditorEngine } from './editor';
import { compileSchema } from './schema';

// URL safety and safe rendering in the engine (KM-11): what enters through a document, an operation or a command, and what
// the schema renders.

const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });
const text = (value: string, ...marks: unknown[]) => ({ type: 'text', text: value, ...(marks.length ? { marks } : {}) });
const link = (href: string, title?: string) => ({ type: 'link', attrs: { href, title: title ?? null } });

const create = (textType: TextType = markdown, value?: string) => new EditorEngine({ textType, value, onChange: () => undefined, onContentDropped: () => undefined });

/** The ways a URL gets past a naive check. */
const UNSAFE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '  javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  '\u0001javascript:alert(1)',
  'jav&#x61;script:alert(1)',
  'javascript&colon;alert(1)',
  'javascript&#58;alert(1)',
  'javascript%3Aalert(1)',
  'data:text/html;base64,PHNjcmlwdD4=',
  'vbscript:msgbox(1)',
  'file:///etc/passwd',
  'blob:https://example.com/x',
  '\u00a0javascript:alert(1)',
];

describe('a document with a URL that is not safe', () => {
  it.each(UNSAFE)('drops the link and keeps its text: %j', href => {
    const engine = create();
    engine.setDocument(doc(paragraph(text('before '), text('click', link(href)), text(' after'))));
    expect(engine.getDocument()).toEqual(doc(paragraph(text('before click after'))));
  });

  it.each(UNSAFE)('drops the image and keeps its alt text: %j', src => {
    const engine = create();
    engine.setDocument(doc(paragraph(text('a '), { type: 'image', attrs: { src, alt: 'the alt', title: null } }, text(' b'))));
    expect(engine.getDocument()).toEqual(doc(paragraph(text('a the alt b'))));
  });

  it('keeps a safe link and a safe image', () => {
    const engine = create();
    const safe = doc(
      paragraph(text('a', link('https://example.com/a')), text('b', link('/relative')), text('c', link('#frag')), text('d', link('mailto:a@b.c')), text('e', link('tel:+3312345'))),
      paragraph({ type: 'image', attrs: { src: 'https://example.com/i.png', alt: 'i', title: null } }),
    );
    engine.setDocument(safe);
    expect(engine.getDocument()).toEqual(safe);
  });

  it('is read the same from a value of the type', () => {
    const engine = create(markdown, '[x](javascript:alert(1)) ![alt](javascript:alert(2))');
    expect(engine.getDocument()).toEqual(doc(paragraph(text('x alt'))));
  });
});

describe('an operation or a command with a URL that is not safe', () => {
  it.each(UNSAFE)('is not applied: exec("link") with %j', href => {
    const engine = create(markdown, 'select me');
    engine.exec('select-all');
    expect(engine.canExec('link', { href })).toBe(false);
    expect(engine.exec('link', { href })).toBe(false);
    expect(engine.getDocument()).toEqual(doc(paragraph(text('select me'))));
  });

  it('does nothing without an href from code: only the prompt of the interface asks for it', () => {
    const engine = create(markdown, 'select me');
    engine.exec('select-all');
    // It could run with a URL, so the button is available and the interface asks; `exec()` never asks.
    expect(engine.canExec('link')).toBe(true);
    expect(engine.exec('link')).toBe(false);
    expect(engine.getDocument()).toEqual(doc(paragraph(text('select me'))));
  });

  it('applies a link with a safe URL', () => {
    const engine = create(markdown, 'select me');
    engine.exec('select-all');
    expect(engine.canExec('link', { href: 'https://example.com' })).toBe(true);
    expect(engine.exec('link', { href: 'https://example.com' })).toBe(true);
    expect(engine.getDocument()).toEqual(doc(paragraph(text('select me', link('https://example.com')))));
  });

  it.each(UNSAFE)('does not apply the operation addMark with %j', href => {
    const engine = create(markdown, 'select me');
    engine.exec('select-all');
    expect(engine.apply([{ op: 'addMark', mark: 'link', attrs: { href } }])).toBe(false);
    expect(engine.getDocument()).toEqual(doc(paragraph(text('select me'))));
  });

  it('does not set an unsafe URL as an attribute of a node', () => {
    const engine = create(markdown, '![alt](https://example.com/i.png)');
    engine.exec('select-all');
    expect(engine.apply([{ op: 'setAttrs', attrs: { src: 'javascript:alert(1)' }, at: 0 }])).toBe(false);
    expect(JSON.stringify(engine.getDocument())).not.toContain('javascript');
  });
});

describe('rendering', () => {
  const render = (type: TextType, json: object) => {
    const schema = compileSchema(type);
    return (DOMSerializer.fromSchema(schema).serializeNode(schema.nodeFromJSON(json)) as HTMLElement).outerHTML;
  };

  it('renders what a node or mark cannot hold as nothing (defence in depth, even past the attribute check)', () => {
    const schema = compileSchema(markdown);
    const serializer = DOMSerializer.fromSchema(schema);
    // Built around `validate`: the attribute check is the first line, the rendering the second.
    const forged = schema.marks.link.create({ href: 'https://example.com' });
    (forged.attrs as { href: string }).href = 'javascript:alert(1)';
    const rendered = serializer.serializeNode(schema.nodes.paragraph.create(null, schema.text('x', [forged]))) as HTMLElement;
    expect(rendered.outerHTML).toBe('<p><a>x</a></p>');
    const image = schema.nodes.image.create({ src: 'https://example.com/i.png', alt: 'a', title: null });
    (image.attrs as { src: string }).src = 'data:text/html,x';
    expect((serializer.serializeNode(image) as HTMLElement).outerHTML).toBe('<img alt="a">');
  });

  const custom = (render: object, attrs: object = { tag: { type: 'string', default: 'p' }, value: { type: 'string', default: '' } }): TextType => ({
    ...plain,
    schema: { blocks: { paragraph: {}, custom: { attrs: attrs as never, render: render as never } } },
  });

  it.each([
    ['script', 'div'],
    ['img onerror=alert(1)', 'div'],
    ['img', 'img'],
    ['iframe', 'div'],
    ['svg', 'div'],
    ['A', 'div'],
    ['<script>', 'div'],
    ['p onclick=alert(1)', 'div'],
    ['', 'div'],
    ['h1', 'h1'],
    ['blockquote', 'blockquote'],
  ])('renders a block whose tag is filled with %j as <%s>', (tag, expected) => {
    const html = render(custom({ tag: '{tag}' }), { type: 'custom', attrs: { tag } });
    expect(html.startsWith(`<${expected}>`)).toBe(true);
    expect(html).not.toMatch(/script|onerror|onclick/);
  });

  it('renders a mark whose tag is filled with script as a span', () => {
    const schema = compileSchema({
      ...plain,
      schema: { blocks: { paragraph: {} }, marks: { odd: { attrs: { tag: { type: 'string', default: 'b' } }, render: { tag: '{tag}' } } } },
    });
    const mark = schema.marks.odd.create({ tag: 'script' });
    const element = DOMSerializer.fromSchema(schema).serializeNode(schema.nodes.paragraph.create(null, schema.text('x', [mark]))) as HTMLElement;
    expect(element.outerHTML).toBe('<p><span>x</span></p>');
  });

  it('drops the event handlers, srcdoc and formaction of a render spec, even when they are static', () => {
    const html = render(custom({ tag: 'div', attrs: { 'onclick': 'alert(1)', 'ONMOUSEOVER': 'x', 'srcdoc': '<b>', 'formaction': 'x', 'data-ok': 'yes', 'title': 'fine' } }), {
      type: 'custom',
    });
    expect(html).toBe('<div data-ok="yes" title="fine"></div>');
  });

  it('passes URL attributes through the URL check', () => {
    const spec = { tag: 'div', attrs: { 'href': '{value}', 'src': '{value}', 'action': '{value}', 'cite': '{value}', 'poster': '{value}', 'xlink:href': '{value}' } };
    const bad = render(custom(spec), { type: 'custom', attrs: { value: 'jav\tascript:alert(1)' } });
    expect(bad).toBe('<div></div>');
    const good = render(custom(spec), { type: 'custom', attrs: { value: 'https://example.com/x' } });
    for (const name of ['href', 'src', 'action', 'cite', 'poster']) expect(good).toContain(`${name}="https://example.com/x"`);
  });

  it('drops style when its value comes from an attribute, and keeps a fixed one', () => {
    const filled = render(custom({ tag: 'div', attrs: { style: 'color: {value}' } }), { type: 'custom', attrs: { value: 'red; background: url(javascript:x)' } });
    expect(filled).toBe('<div></div>');
    const fixed = render(custom({ tag: 'div', attrs: { style: 'color: red' } }), { type: 'custom' });
    expect(fixed).toBe('<div style="color: red;"></div>');
  });

  it('refuses a type that renders a dangerous tag, whatever its case or spacing', () => {
    for (const tag of [
      'script',
      'style',
      'iframe',
      'frame',
      'frameset',
      'object',
      'embed',
      'link',
      'meta',
      'base',
      'template',
      'noscript',
      'svg',
      'math',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'SCRIPT',
      ' iframe ',
    ]) {
      const type = custom({ tag });
      expect(() => compileSchema(type), tag).toThrow(/renders as <.*>/);
    }
    for (const tag of [
      'http://www.w3.org/1999/xhtml script',
      'http://www.w3.org/1999/xhtml  SCRIPT',
      'http://www.w3.org/1999/xhtml\tscript',
      'a b',
      'div\n',
      'p<script>',
      '',
      'ns:script',
      'x y',
    ]) {
      expect(() => compileSchema(custom({ tag })), JSON.stringify(tag)).toThrow(/not an element name|renders as/);
    }
    expect(() => compileSchema({ ...plain, schema: { blocks: { paragraph: {} }, marks: { bad: { render: { tag: 'script' } } } } })).toThrow(/mark "bad"/);
    expect(() => compileSchema({ ...plain, schema: { blocks: { paragraph: {} }, atoms: { bad: { render: { tag: 'iframe' } } } } })).toThrow(/atom "bad"/);
  });
});
