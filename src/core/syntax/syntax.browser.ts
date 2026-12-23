import { describe, expect, it } from 'vitest';
import { html, htmlWithMentions } from '../../../test/fixtures/text-types';
import { html as htmlType } from '../../types/html';
import type { SyntaxDefinition } from '../index';
import { parseMarkup } from './markup-parser';
import { readSyntax, writeSyntax } from './index';

// HTML is read with the browser's DOMParser (the HTML parsing algorithm); without one, with the engine's own tolerant
// parser. Both read what the engine writes, and common HTML, the same.

const sources = [
  '<h2>T</h2>\n<p>a <strong>b</strong> <em>c</em> <a href="u?a=1&amp;b=2">l</a><br>c &amp; &lt;d&gt; &#233;&eacute;</p>',
  '<ul>\n<li>\n<p>a</p>\n<ol start="3">\n<li><p>b</p></li>\n</ol>\n</li>\n</ul>',
  '<pre><code class="language-js">a &lt; b\n  c</code></pre>\n<pre>\n\nx</pre>',
  '<p>a<p>b<ul><li>c<li>d</ul><!-- comment --><style>p {}</style><script>alert(1)</script>',
  '<blockquote><p>q<div>block</div>tail</blockquote><b>bold <i>both</b> italic</i>',
];

describe('the syntax engine in a browser', () => {
  it('reads HTML with DOMParser', () => {
    expect(typeof DOMParser).toBe('function');
    expect(readSyntax(html, html.syntax as SyntaxDefinition, sources[0]).content[1]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'a ' },
        { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'c', marks: [{ type: 'italic' }] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'l', marks: [{ type: 'link', attrs: { href: 'u?a=1&b=2' } }] },
        { type: 'hardBreak' },
        { type: 'text', text: 'c & <d> éé' },
      ],
    });
  });

  it.each(sources)('reads %j as the tolerant parser does, and what it writes back', source => {
    const syntax = html.syntax as SyntaxDefinition;
    const document = readSyntax(html, syntax, source);
    const written = writeSyntax(html, syntax, document);
    expect(writeSyntax(html, syntax, readSyntax(html, syntax, written))).toBe(written);
    // The tolerant parser, on what the engine writes, gives the same tree as DOMParser.
    const domParser = globalThis.DOMParser;
    try {
      (globalThis as { DOMParser?: unknown }).DOMParser = undefined;
      expect(readSyntax(html, syntax, written)).toEqual(document);
    } finally {
      globalThis.DOMParser = domParser;
    }
    expect(parseMarkup(written, false).length).toBeGreaterThan(0);
  });

  it.each(sources)('the HTML type reads %j with both parsers as the same document', source => {
    const syntax = htmlType.syntax as SyntaxDefinition;
    const document = readSyntax(htmlType, syntax, source);
    const domParser = globalThis.DOMParser;
    try {
      (globalThis as { DOMParser?: unknown }).DOMParser = undefined;
      expect(readSyntax(htmlType, syntax, writeSyntax(htmlType, syntax, document))).toEqual(document);
    } finally {
      globalThis.DOMParser = domParser;
    }
  });

  it('runs no script and loads nothing while it reads', () => {
    const before = performance.getEntriesByType('resource').length;
    const marker = '__kmSyntaxReadRan';
    readSyntax(
      htmlWithMentions,
      htmlWithMentions.syntax as SyntaxDefinition,
      `<img src="/km-nothing.png" onerror="window.${marker}=1"><script>window.${marker}=1</script><p>x</p>`,
    );
    expect((window as unknown as Record<string, unknown>)[marker]).toBeUndefined();
    expect(performance.getEntriesByType('resource').length).toBe(before);
  });
});
