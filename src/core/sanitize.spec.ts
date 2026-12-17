import { describe, expect, it } from 'vitest';
import type { KmDocument } from './document';
import { readValue } from './format';
import { hasUnsafeUrl, sanitizeDocument } from './sanitize';
import type { TextTypeSchema } from './schema';
import { markdown } from '../types/markdown';

const schema: TextTypeSchema = {
  blocks: { paragraph: {}, embed: { attrs: { url: { type: 'string', format: 'url', default: '' } }, content: '' }, plain: {} },
  marks: { link: { attrs: { href: { type: 'string', format: 'url' } } }, bold: {} },
  atoms: { image: { attrs: { src: { type: 'string', format: 'url' }, alt: { type: 'string', default: '' } }, text: '[{alt}]' } },
};
const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;

describe('sanitizeDocument', () => {
  it('returns the same document when nothing is unsafe, and when the schema has no URL', () => {
    const safe = doc({ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href: '/x' } }] }] });
    expect(sanitizeDocument(schema, safe)).toBe(safe);
    expect(sanitizeDocument({ blocks: { paragraph: {} } }, safe)).toBe(safe);
  });

  it('drops a link and keeps the other marks and the text', () => {
    const result = sanitizeDocument(
      schema,
      doc({ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }),
    );
    expect(result).toEqual(doc({ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }] }] }));
  });

  it('replaces an atom by its text, in the marks it had', () => {
    const result = sanitizeDocument(schema, doc({ type: 'paragraph', content: [{ type: 'image', attrs: { src: 'data:text/html,x', alt: 'alt' }, marks: [{ type: 'bold' }] }] }));
    expect(result).toEqual(doc({ type: 'paragraph', content: [{ type: 'text', text: '[alt]', marks: [{ type: 'bold' }] }] }));
  });

  it('removes an atom without a text', () => {
    const result = sanitizeDocument(
      { ...schema, atoms: { image: { attrs: { src: { type: 'string', format: 'url' } } } } },
      doc({ type: 'paragraph', content: [{ type: 'image', attrs: { src: 'javascript:x' } }] }),
    );
    expect(result).toEqual(doc({ type: 'paragraph', content: [] }));
  });

  it('resets the URL attribute of a block to its default', () => {
    const result = sanitizeDocument(schema, doc({ type: 'embed', attrs: { url: 'javascript:alert(1)' } }));
    expect(result).toEqual(doc({ type: 'embed', attrs: { url: '' } }));
  });

  it('does not change the document it was given', () => {
    const input = doc({ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href: 'javascript:x' } }] }] });
    const copy = JSON.parse(JSON.stringify(input));
    sanitizeDocument(schema, input);
    expect(input).toEqual(copy);
  });

  it('tells about an attribute', () => {
    expect(hasUnsafeUrl(schema, 'marks', 'link', { href: 'javascript:x' })).toBe(true);
    expect(hasUnsafeUrl(schema, 'marks', 'link', { href: 'https://example.com' })).toBe(false);
    expect(hasUnsafeUrl(schema, 'marks', 'bold', {})).toBe(false);
    expect(hasUnsafeUrl(schema, 'marks', 'link', undefined)).toBe(false);
  });
});

describe('readValue sanitizes what the syntax reads', () => {
  it.each(['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html;base64,AAAA', '&#106;avascript:alert(1)', 'java&#x09;script:alert(1)', 'javascript&colon;alert(1)'])(
    'drops a Markdown link to %s and keeps its text',
    href => {
      const document = readValue(markdown, `[click](${href})`);
      expect(JSON.stringify(document)).not.toMatch(/"link"/);
      expect(document.content?.[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'click' }] });
    },
  );

  it('keeps the link of a safe URL, relative or absolute', () => {
    for (const href of ['https://example.com/a?b=c#d', '/path', '../up', '#top', 'mailto:a@example.com', 'tel:+33123']) {
      expect(JSON.stringify(readValue(markdown, `[x](${href})`))).toContain('"link"');
    }
  });

  it('drops an autolink that is not safe', () => {
    expect(JSON.stringify(readValue(markdown, '<javascript:alert(1)>'))).not.toContain('"link"');
  });
});
