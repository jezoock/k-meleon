import { describe, expect, it } from 'vitest';
import { DANGEROUS_TAGS, SAFE_TAGS, isDangerousTag, isSafeRenderedAttribute, isTagName, safeTag } from './render';
import { checkSchema } from './format';
import type { TextType } from './text-type';
import { SchemaDefinitionError } from './render';

describe('safe rendering', () => {
  it('lists the dangerous elements', () => {
    expect([...DANGEROUS_TAGS].sort()).toEqual(
      [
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
      ].sort(),
    );
    for (const tag of DANGEROUS_TAGS) expect(SAFE_TAGS.has(tag), tag).toBe(false);
  });

  it.each([
    ['p', true],
    ['h1', true],
    ['my-element', true],
    ['P', false],
    ['', false],
    ['1a', false],
    ['a b', false],
    ['img onerror=alert(1)', false],
    ['<script>', false],
    ['a\nb', false],
  ])('isTagName(%j) is %s', (tag, expected) => expect(isTagName(tag)).toBe(expected));

  it('isDangerousTag ignores case and spaces', () => {
    expect(isDangerousTag('SCRIPT')).toBe(true);
    expect(isDangerousTag(' iframe ')).toBe(true);
    expect(isDangerousTag('p')).toBe(false);
  });

  it.each([
    ['p', 'div', 'p'],
    ['script', 'div', 'div'],
    ['script', 'span', 'span'],
    ['iframe', 'span', 'span'],
    ['img onerror=alert(1)', 'div', 'div'],
    ['custom-element', 'span', 'span'],
    ['SCRIPT', 'div', 'div'],
    ['', 'span', 'span'],
    ['h2', 'div', 'h2'],
    ['em', 'span', 'em'],
  ] as const)('safeTag(%j, %s) is %s', (tag, fallback, expected) => expect(safeTag(tag, fallback)).toBe(expected));

  it.each([
    ['onclick', 'alert(1)', false, false],
    ['onerror', '', false, false],
    ['ONLOAD', 'x', false, false],
    ['on', 'x', false, false],
    ['srcdoc', '<b>', false, false],
    ['formaction', 'x', false, false],
    ['href', 'javascript:alert(1)', false, false],
    ['HREF', 'jav\tascript:alert(1)', true, false],
    ['src', 'data:text/html,x', false, false],
    ['action', 'vbscript:x', false, false],
    ['cite', 'javascript:x', false, false],
    ['poster', 'javascript:x', false, false],
    ['xlink:href', 'javascript:x', false, false],
    ['href', 'https://example.com', false, true],
    ['href', '/relative', true, true],
    ['style', 'color: red', false, true],
    ['style', 'color: {x}', true, false],
    ['title', 'fine', true, true],
    ['data-id', '1', true, true],
    ['bad name', 'x', false, false],
    ['on click', 'x', false, false],
  ])('isSafeRenderedAttribute(%j, %j, fromPlaceholder %s) is %s', (name, value, fromPlaceholder, expected) =>
    expect(isSafeRenderedAttribute(name, value, fromPlaceholder)).toBe(expected),
  );
});

describe('checkSchema', () => {
  const type = (schema: TextType['schema']): TextType => ({ name: 'unsafe', label: 'Unsafe', schema, syntax: {} });

  it('accepts a schema that renders safely', () => {
    expect(() => checkSchema(type({ blocks: { paragraph: { render: { tag: 'p' } } }, marks: { bold: { render: { tag: 'strong' } } } }))).not.toThrow();
    expect(() => checkSchema(type({ blocks: { paragraph: { render: { tag: '{tag}' }, attrs: { tag: { type: 'string', default: 'p' } } } } }))).not.toThrow();
  });

  it.each([...DANGEROUS_TAGS])('refuses a block that renders as <%s>', tag => {
    expect(() => checkSchema(type({ blocks: { paragraph: { render: { tag } } } }))).toThrow(SchemaDefinitionError);
  });

  it.each(['http://www.w3.org/1999/xhtml script', 'HTTP://WWW.W3.ORG/1999/XHTML SCRIPT', 'http://www.w3.org/1999/xhtml\tscript', 'a b', ' p', 'p ', 'img onerror=x', ''])(
    'refuses a fixed tag that is not an element name: %j',
    tag => {
      expect(() => checkSchema(type({ blocks: { paragraph: { render: { tag } } } }))).toThrow(SchemaDefinitionError);
    },
  );

  it('names the type, the kind and the node', () => {
    expect(() => checkSchema(type({ blocks: { paragraph: {} }, marks: { odd: { render: { tag: 'script' } } } }))).toThrow(
      'The schema of the text type "unsafe" (mark "odd") renders as <script>',
    );
    expect(() => checkSchema(type({ blocks: { paragraph: {} }, atoms: { odd: { render: { tag: 'iframe' } } } }))).toThrow(/atom "odd"/);
  });
});
