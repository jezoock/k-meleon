// Linked entities in the text types (KM-40, docs/adr/0006-plugins-and-entities.md): `[@Léa](km:user/42)` in Markdown,
// `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML, the label elsewhere; the limits that make one; what reads as
// text instead; the time on hostile input; the conversions; the static HTML; reading them without an editor.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode } from '../src/core';
import { readValue, writeValue } from '../src/core/format';
import { ENTITY_KIND, decodeEntityId, encodeEntityId, entitiesOf, entityAttrProblem, isEntity, normalizeEntity } from '../src/core/entity';
import { readEntities } from '../src/core/read-entities';
import { prepareConversion } from '../src/core/conversion';
import { sanitizeDocument } from '../src/core/sanitize';
import { isSafeUrl } from '../src/core/url';
import { convertDocument } from '../src/engine/conversion';
import { BASE_BLOCK_TYPES, createBlockTypeRegistry, renderBlocksToHtml } from '../src/core/blocks';
import { html } from '../src/types/html';
import { markdown } from '../src/types/markdown';
import { plain } from '../src/types/plain';
import { rtf } from '../src/types/rtf';
import { screenplay } from '../src/types/screenplay';
import { expectLinearTime } from './helpers/timing';

const entity = (kind: string, id: string, label: string, marks?: unknown[]): KmNode => ({ type: 'entity', attrs: { kind, id, label }, ...(marks ? { marks } : {}) }) as KmNode;
const t = (text: string, marks?: unknown[]): KmNode => ({ type: 'text', text, ...(marks ? { marks } : {}) }) as KmNode;
const doc = (...content: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'paragraph', content }] }) as KmDocument;
const lea = entity('user', '42', '@Léa');

describe('what an entity holds', () => {
  it('takes a lowercase kind of 1 to 32 characters, an id and a one-line label of 1 to 256', () => {
    expect(new RegExp(`^${ENTITY_KIND}$`).test('jira-issue2')).toBe(true);
    for (const kind of ['user', 'a', 'a'.repeat(32), 'tag-2']) expect(entityAttrProblem('kind', kind)).toBeUndefined();
    for (const kind of ['', 'User', '2user', '-a', 'a'.repeat(33), 'a_b', 'a b', 'é']) expect(entityAttrProblem('kind', kind)).toBeDefined();
    for (const id of ['42', 'a/b )%é😀', 'x'.repeat(256)]) expect(entityAttrProblem('id', id)).toBeUndefined();
    for (const id of ['', 'x'.repeat(257), '\uD800', 'a\uDC00']) expect(entityAttrProblem('id', id)).toBeDefined();
    for (const label of ['@Léa', '**@Léa**', 'x'.repeat(256)]) expect(entityAttrProblem('label', label)).toBeUndefined();
    for (const label of ['', 'x'.repeat(257), 'a\nb', 'a\rb', '\uD83D']) expect(entityAttrProblem('label', label)).toBeDefined();
    expect(entityAttrProblem('id', 42)).toBeDefined();
    expect(isEntity({ kind: 'user', id: '42', label: '@Léa' })).toBe(true);
    expect(isEntity({ kind: 'user', id: '42' })).toBe(false);
  });

  it('percent-encodes an id so that it always reads back', () => {
    expect(encodeEntityId("a/b )%é(*)!'~-._")).toBe('a%2Fb%20%29%25%C3%A9%28%2A%29%21%27~-._');
    expect(encodeEntityId('\uD800')).toBeNull();
    expect(decodeEntityId('%c3%a9%2f')).toBe('é/');
    expect(decodeEntityId('%zz')).toBeNull();
    expect(decodeEntityId('%FF')).toBeNull();
    const samples = ['42', ' ', '%', '%25', '](km:x/y)', '\\', '[', '😀', 'line\nend', '\u0000', '中文', 'a&amp;b'];
    for (const id of samples) expect(decodeEntityId(encodeEntityId(id) as string)).toBe(id);
  });

  it('has no control character: an id with one is none, a label is read without them (a tab is a space)', () => {
    for (const id of ['a\u0000b', '\u0001', 'a\tb', 'a\u001Fb', 'a\u007Fb']) expect(entityAttrProblem('id', id)).toBeDefined();
    for (const label of ['@a\u0000b', 'a\tb', 'a\u007F']) expect(entityAttrProblem('label', label)).toBeDefined();
    expect(normalizeEntity({ kind: 'user', id: '1', label: '@a\u0000b\u0007' }).label).toBe('@ab');
    expect(normalizeEntity({ kind: 'user', id: '1', label: '@a\tb' }).label).toBe('@a b');
    // Markdown and HTML read the same: neither keeps a NUL (HTML's parser would drop it where Markdown kept `%00`).
    const nul = entity('user', '1', '@a\u0000b');
    for (const type of [markdown, html]) expect(readEntities(type, writeValue(type, doc(nul)))).toEqual([{ kind: 'user', id: '1', label: '@ab' }]);
    expect(readEntities(markdown, '[@a](km:user/x%00y)')).toEqual([]);
    expect(readEntities(html, '<p><span data-km-entity="user" data-id="x&#1;y">@a</span></p>')).toEqual([]);
  });

  it('is never a link: the km: scheme is refused', () => {
    expect(isSafeUrl('km:user/42')).toBe(false);
    expect(isSafeUrl('KM:user/42')).toBe(false);
  });
});

describe('Markdown: [@Léa](km:user/42)', () => {
  const read = (source: string) => readValue(markdown, source);
  const write = (document: KmDocument) => writeValue(markdown, document);

  it('reads and writes an entity, before the link it looks like', () => {
    expect(read('hi [@Léa](km:user/42) and [site](https://x)')).toEqual(doc(t('hi '), lea, t(' and '), t('site', [{ type: 'link', attrs: { href: 'https://x', title: null } }])));
    expect(write(doc(t('hi '), lea, t('!')))).toBe('hi [@Léa](km:user/42)!');
  });

  it('round-trips any id and label: the id percent-encoded, the brackets and backslashes of the label escaped', () => {
    const ids = ['42', 'a/b', 'x)y', 'with space', '100%', 'é😀', '](km:a/b)', 'a\\b', "!'()*", '~-._', 'x'.repeat(256)];
    const labels = ['@Léa', '@L[é]a', 'a]b', 'a\\b', '**x**', '`x`', '<x>', '&amp;', '#tag', 'x'.repeat(256)];
    for (const id of ids) {
      for (const label of labels) {
        const document = doc(t('a '), entity('user-x', id, label), t(' b'));
        const value = write(document);
        expect(read(value), value).toEqual(document);
      }
    }
    expect(write(doc(entity('tag', 'a/b c', '@L[x]')))).toBe('[@L\\[x\\]](km:tag/a%2Fb%20c)');
  });

  it('reads percent-escapes in either case, and the characters of a path as they are', () => {
    expect(read('[@a](km:user/a%2fb%C3%A9)')).toEqual(doc(entity('user', 'a/bé', '@a')));
    expect(read("[@a](km:user/a@b:c!$'*+,;=)")).toEqual(doc(entity('user', "a@b:c!$'*+,;=", '@a')));
    // Written back in the canonical form, once edited.
    expect(write(read('[@a](km:user/a%2fb)'))).toBe('[@a](km:user/a%2Fb)');
  });

  it('takes the label as plain text: no emphasis, code or link inside the brackets', () => {
    expect(read('[**@Léa**](km:user/42)')).toEqual(doc(entity('user', '42', '**@Léa**')));
    expect(read('[`x` *y*](km:tag/1)')).toEqual(doc(entity('tag', '1', '`x` *y*')));
    expect(read('[a\\]b &amp; \\*](km:tag/1)')).toEqual(doc(entity('tag', '1', 'a]b & *')));
    expect(write(read('[**@Léa**](km:user/42)'))).toBe('[**@Léa**](km:user/42)');
  });

  it('reads a label wrapped over lines as one line, its line ends and the spaces around them one space', () => {
    expect(read('[@Léa\nDupont](km:user/42)')).toEqual(doc(entity('user', '42', '@Léa Dupont')));
    expect(read('see [@Léa  \n   Dupont](km:user/42) now')).toEqual(doc(t('see '), entity('user', '42', '@Léa Dupont'), t(' now')));
    expect(read('[ @Léa ](km:user/42)')).toEqual(doc(lea));
    expect(write(read('[@Léa\nDupont](km:user/42)'))).toBe('[@Léa Dupont](km:user/42)');
    // A blank line ends the paragraph: no entity across it.
    expect(JSON.stringify(read('[@Léa\n\nDupont](km:user/42)'))).not.toContain('"entity"');
  });

  it('keeps the marks around an entity', () => {
    const document = doc(entity('user', '42', '@Léa', [{ type: 'bold' }]), t(' x'));
    expect(write(document)).toBe('**[@Léa](km:user/42)** x');
    expect(read('**[@Léa](km:user/42)** x')).toEqual(document);
    expect(read('[see [@Léa](km:user/42)](https://x)')).toEqual(
      doc(t('see ', [{ type: 'link', attrs: { href: 'https://x', title: null } }]), entity('user', '42', '@Léa', [{ type: 'link', attrs: { href: 'https://x', title: null } }])),
    );
  });

  it('reads what does not fit as a link to a URL that is not safe: its text, never a link', () => {
    const cases: [string, KmNode[]][] = [
      ['[@Léa](km:User/42)', [t('@Léa')]],
      ['[@Léa](km:2user/42)', [t('@Léa')]],
      [`[@Léa](km:${'a'.repeat(33)}/42)`, [t('@Léa')]],
      ['[@Léa](km:user/)', [t('@Léa')]],
      ['[@Léa](km:user)', [t('@Léa')]],
      ['[@Léa](km:user/%zz)', [t('@Léa')]],
      ['[@Léa](km:user/%FF)', [t('@Léa')]],
      ['[@Léa](km:user/%2)', [t('@Léa')]],
      ['[@Léa](km:user/a b)', [t('[@Léa](km:user/a b)')]],
      [`[@Léa](km:user/${'x'.repeat(257)})`, [t('@Léa')]],
      [`[@Léa](km:user/${'%41'.repeat(257)})`, [t('@Léa')]],
      [`[${'x'.repeat(257)}](km:user/42)`, [t('x'.repeat(257))]],
      ['[](km:user/42)', []],
      ['[**@Léa**](km:User/42)', [t('@Léa', [{ type: 'bold' }])]],
      ['<km:user/42>', [t('<km:user/42>')]],
    ];
    for (const [source, content] of cases) {
      const read = readValue(markdown, source);
      expect(read, source).toEqual(content.length ? doc(...content) : { type: 'doc', content: [{ type: 'paragraph' }] });
      expect(JSON.stringify(read), source).not.toContain('"link"');
    }
  });

  it('writes an entity that does not fit as its label', () => {
    expect(write(doc(t('a '), entity('User', '42', '@Léa')))).toBe('a @Léa');
    expect(write(doc(entity('user', '', '@Léa')))).toBe('@Léa');
    expect(write(doc(entity('user', '42', 'x'.repeat(300))))).toBe('x'.repeat(300));
  });

  it('reads in linear time, whatever the brackets, schemes and escapes', () => {
    const run = (value: string) => write(read(value));
    expectLinearTime(n => '['.repeat(n) + '](km:user/1)', run, 100_000, 'brackets');
    expectLinearTime(n => '[a](km:'.repeat(n), run, 50_000, 'openings');
    expectLinearTime(n => '[a](km:user/' + '%'.repeat(n), run, 100_000, 'percent signs');
    expectLinearTime(n => `[a](km:user/${'%41'.repeat(n)})`, run, 50_000, 'escapes');
    expectLinearTime(n => '[@a](km:user/1) '.repeat(n), run, 20_000, 'entities');
    expectLinearTime(n => `[${'\\]'.repeat(n)}](km:user/1)`, run, 50_000, 'escaped brackets');
    expectLinearTime(n => '[x\\'.repeat(n) + '](km:user/1)', run, 50_000, 'backslashes');
    expectLinearTime(n => `[${'a \n '.repeat(n)}](km:user/1)`, run, 50_000, 'wrapped labels');
    expectLinearTime(n => `[${' '.repeat(n)}x](km:user/1)`, run, 100_000, 'spaces in a label');
    // Growth, not speed, is tested: the nine sources together take about 2.5 s on a developer's machine, and came past the
    // default 5 s on a loaded runner (as the pathological sources of src/core/syntax/syntax.spec.ts, which have 20 s too).
  }, 20_000);
});

describe('HTML: <span data-km-entity="user" data-id="42">@Léa</span>', () => {
  const read = (source: string) => readValue(html, source);
  const write = (document: KmDocument) => writeValue(html, document);

  it('reads and writes the span, its two attributes and its text only', () => {
    expect(read('<p>hi <span data-km-entity="user" data-id="42" class="x" style="color:red" onclick="x()">@Léa</span></p>')).toEqual(doc(t('hi '), lea));
    expect(write(doc(t('hi '), lea))).toBe('<p>hi <span data-km-entity="user" data-id="42">@Léa</span></p>');
    expect(read('<p><span data-km-entity="user" data-id="42"><b>@</b>Léa</span></p>')).toEqual(doc(lea));
  });

  it('reads a label that a formatter wrapped: its line ends and the white space around them one space, trimmed', () => {
    expect(read('<p><span data-km-entity="user" data-id="42">\n  @Léa\n</span></p>')).toEqual(doc(lea));
    expect(read('<p><span data-km-entity="user" data-id="42">@Léa\n    Dupont</span></p>')).toEqual(doc(entity('user', '42', '@Léa Dupont')));
    expect(read('<p><span data-km-entity="user" data-id="42">@Léa<br>Dupont</span></p>')).toEqual(doc(entity('user', '42', '@Léa Dupont')));
    expect(readEntities(html, '<p>\n  <span data-km-entity="user" data-id="42">\n    @Léa\n  </span>\n</p>')).toEqual([{ kind: 'user', id: '42', label: '@Léa' }]);
  });

  it('reads nested spans in linear time, and a span of many children without throwing', () => {
    const run = (value: string) => readEntities(html, value);
    const nested = (open: string, inner: string) => (n: number) => '<p>' + open.repeat(200) + inner.repeat(n) + '</span>'.repeat(200) + '</p>';
    expectLinearTime(nested('<span data-km-entity="X" data-id="1">', 'a<!---->'), run, 50_000, 'nested spans that are no entity');
    expectLinearTime(nested('<span data-km-entity="user" data-id="1">', '<i>a</i>'), run, 50_000, 'nested entities with long labels');
    expectLinearTime(nested('<span data-km-entity="user" data-id="1">', '<i></i>'), run, 50_000, 'nested entities of empty elements');
    expect(run('<p><span>' + '<i>a</i>'.repeat(130_000) + '</span></p>')).toEqual([]);
    // Growth, not speed, as for Markdown above: about 2 s on a developer's machine, and past the default 5 s on a loaded runner.
  }, 20_000);

  it('escapes the values, and reads them back', () => {
    const document = doc(entity('user', '"><script>x</script>&', '<b>@Léa</b> & "x"'));
    const value = write(document);
    expect(value).toBe('<p><span data-km-entity="user" data-id="&quot;&gt;&lt;script&gt;x&lt;/script&gt;&amp;">&lt;b&gt;@Léa&lt;/b&gt; &amp; "x"</span></p>');
    expect(read(value)).toEqual(document);
  });

  it('reads any other span as its content', () => {
    expect(read('<p><span>a</span> <span data-km-entity="user">b</span> <span data-id="1">c</span></p>')).toEqual(doc(t('a b c')));
    expect(read('<p><span data-km-entity="User" data-id="42">@L</span></p>')).toEqual(doc(t('@L')));
    expect(read('<p><span data-km-entity="user" data-id="">@L</span></p>')).toEqual(doc(t('@L')));
    expect(read(`<p><span data-km-entity="user" data-id="${'x'.repeat(257)}">@L</span></p>`)).toEqual(doc(t('@L')));
  });
});

describe('the types without entities, and conversions', () => {
  it('keep the label as text, and the conversion reports it', () => {
    const document = doc(t('hi '), lea, t('!'));
    for (const target of [plain, rtf, screenplay]) {
      const { document: converted, losses } = prepareConversion(markdown, target, document);
      expect(losses).toEqual([{ kind: 'atom', name: 'entity', count: 1, fallback: 'text' }]);
      expect(JSON.stringify(converted)).toContain('"text":"@Léa"');
    }
    expect(writeValue(plain, convertDocument(markdown, plain, document).document)).toBe('hi @Léa!');
    expect(writeValue(screenplay, convertDocument(markdown, screenplay, document).document)).toContain('hi @Léa!');
  });

  it('keep entities between Markdown and HTML, without a loss', () => {
    const { document, losses } = convertDocument(markdown, html, doc(t('hi '), lea));
    expect(losses).toEqual([]);
    expect(writeValue(html, document)).toBe('<p>hi <span data-km-entity="user" data-id="42">@Léa</span></p>');
  });

  it('a document given with an entity that does not fit has its label instead', () => {
    expect(sanitizeDocument(markdown.schema, doc(entity('User', '1', '@a'), entity('user', '1', '@b')))).toEqual(doc(t('@a'), entity('user', '1', '@b')));
    expect(sanitizeDocument(markdown.schema, doc(entity('user', '1', '\n  @a\n  b ')))).toEqual(doc(entity('user', '1', '@a b')));
  });
});

describe('reading the entities of a value (readEntities)', () => {
  it('gives them in the order of the text, nested ones too', () => {
    const value = '# [@Léa](km:user/42)\n\n- a [#x](km:tag/x%2Fy)\n  > [@Bob](km:user/7) [@Léa](km:user/42)\n\n[no](km:User/1)';
    expect(readEntities(markdown, value)).toEqual([
      { kind: 'user', id: '42', label: '@Léa' },
      { kind: 'tag', id: 'x/y', label: '#x' },
      { kind: 'user', id: '7', label: '@Bob' },
      { kind: 'user', id: '42', label: '@Léa' },
    ]);
    expect(readEntities(html, '<p><span data-km-entity="user" data-id="42">@Léa</span></p>')).toEqual([{ kind: 'user', id: '42', label: '@Léa' }]);
    expect(readEntities(plain, '[@Léa](km:user/42)')).toEqual([]);
    expect(entitiesOf(doc(entity('User', '1', 'x')))).toEqual([]);
  });

  it('is linear in a deep document', () => {
    expectLinearTime(
      n => '> '.repeat(n) + '[@a](km:user/1)',
      value => readEntities(markdown, value),
      2_000,
    );
  });
});

describe('the static HTML (renderBlocksToHtml)', () => {
  const registry = createBlockTypeRegistry(BASE_BLOCK_TYPES);
  const render = async (text: string, textType = 'markdown') =>
    (await renderBlocksToHtml(`<!-- km:paragraph {"textType":"${textType}"} -->\n${text}\n<!-- /km:paragraph -->`, { registry, textTypes: [markdown, html] })).html;

  it('writes an entity as a span with its kind and id as data, never a link', async () => {
    expect(await render('hi [@Léa](km:user/42)')).toBe('<p>hi <span class="km-entity" data-km-entity="user" data-id="42">@Léa</span></p>');
    expect(await render('<p><span data-km-entity="tag" data-id="a/b">#x</span></p>', 'html')).toBe('<p><span class="km-entity" data-km-entity="tag" data-id="a/b">#x</span></p>');
  });

  it('escapes every value', async () => {
    const out = await render('[\\<img src=x onerror=a()\\> "\'](km:user/%22%3E%3Cscript%3E)');
    expect(out).toBe(
      '<p><span class="km-entity" data-km-entity="user" data-id="&quot;&gt;&lt;script&gt;">&lt;img src=x onerror=a()&gt; &quot;&#39;</span></p>'.replace('&quot;&#39;<', '"\'<'),
    );
    expect(out).not.toMatch(/<(?!\/?(p|span)\b)/);
  });
});
