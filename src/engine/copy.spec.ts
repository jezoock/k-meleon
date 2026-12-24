import { describe, expect, it } from 'vitest';
import type { TextType } from '../core';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { cleanClipboardTree, clipboardSerializer } from './copy';
import { EditorEngine } from './editor';
import { compileSchema } from './schema';

// The HTML copy writes: the rendering of the schema, through the allow-list of elements and attributes.

const tree = (html: string): HTMLElement => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

const cleaned = (html: string) => {
  const root = tree(html);
  cleanClipboardTree(root);
  return root.innerHTML;
};

describe('cleanClipboardTree', () => {
  it('keeps the elements of the allow-list with their text', () => {
    expect(cleaned('<h1>T</h1><p>a <strong>b</strong> <em>c</em> <code>d</code></p><ul><li><p>x</p></li></ul><blockquote><p>q</p></blockquote><hr>')).toBe(
      '<h1>T</h1><p>a <strong>b</strong> <em>c</em> <code>d</code></p><ul><li><p>x</p></li></ul><blockquote><p>q</p></blockquote><hr>',
    );
  });

  it('removes what runs code or loads documents, with its content', () => {
    expect(cleaned('<p>a</p><script>alert(1)</script><iframe src="https://x"></iframe><style>p{}</style><object data="x"></object><form><input></form><p>b</p>')).toBe(
      '<p>a</p><p>b</p>',
    );
  });

  it('replaces an element that is not on the list by its content', () => {
    expect(cleaned('<p>a<font color="red">b</font><custom-el>c</custom-el></p>')).toBe('<p>abc</p>');
  });

  it('removes every event handler, the style and the classes and attributes of the engine', () => {
    expect(
      cleaned(
        '<p onclick="x()" ONMOUSEOVER="y()" style="color:red" class="km-block-x ProseMirror" id="i" data-pm-slice="1 1 []" contenteditable="true" draggable="true" title="T" lang="fr">a</p>',
      ),
    ).toBe('<p title="T" lang="fr">a</p>');
  });

  it('keeps a URL only when it is safe', () => {
    expect(cleaned('<a href="https://example.com/p?q=1" title="t" target="_blank" rel="x">ok</a>')).toBe('<a href="https://example.com/p?q=1" title="t">ok</a>');
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', ' javascript:alert(1)']) {
      expect(cleaned(`<a href="${href}">x</a>`)).toBe('<a>x</a>');
    }
    expect(cleaned('<img src="javascript:x" alt="a"><img src="https://e.com/i.png" alt="b" onerror="x()">')).toBe('<img alt="a"><img src="https://e.com/i.png" alt="b">');
    expect(cleaned('<a href="/rel">r</a><a href="#f">f</a><a href="mailto:a@b.c">m</a>')).toBe('<a href="/rel">r</a><a href="#f">f</a><a href="mailto:a@b.c">m</a>');
  });

  it('keeps the rest of an info string as data, on a code block only', () => {
    expect(cleaned('<pre data-km-info="a &quot;b&quot;"><code>x</code></pre>')).toBe('<pre data-km-info="a &quot;b&quot;"><code>x</code></pre>');
    expect(cleaned('<p data-km-info="x">a</p><pre class="k" data-other="x"><code data-km-info="y">x</code></pre>')).toBe('<p>a</p><pre><code>x</code></pre>');
  });

  it('keeps the language class of code and nothing else', () => {
    expect(cleaned('<pre><code class="language-js">x</code></pre>')).toBe('<pre><code class="language-js">x</code></pre>');
    expect(cleaned('<pre><code class="evil language-js">x</code></pre>')).toBe('<pre><code>x</code></pre>');
    expect(cleaned('<p class="language-js">x</p>')).toBe('<p>x</p>');
  });

  it('keeps what an ordered list and an entity need', () => {
    expect(cleaned('<ol start="3" data-x="1"><li>a</li></ol><span data-km-entity="mention" data-id="7" class="c">@x</span>')).toBe(
      '<ol start="3"><li>a</li></ol><span data-km-entity="mention" data-id="7">@x</span>',
    );
  });

  it('removes comments', () => {
    expect(cleaned('<p>a<!-- secret --></p>')).toBe('<p>a</p>');
  });
});

describe('clipboardSerializer', () => {
  const html = (type: TextType, value: string) => {
    const engine = new EditorEngine({ textType: type, value });
    const schema = compileSchema(type);
    const root = document.createElement('div');
    root.appendChild(clipboardSerializer(schema).serializeFragment(schema.nodeFromJSON(engine.getDocument()).content, { document }));
    return root.innerHTML;
  };

  it('renders a Markdown document as HTML with no class or attribute of the engine', () => {
    expect(html(markdown, '# Title\n\nA **bold** [link](https://example.com "T") and `code`.\n\n```js\nlet x;\n```\n\n3. three')).toBe(
      '<h1>Title</h1><p>A <strong>bold</strong> <a href="https://example.com" title="T">link</a> and <code>code</code>.</p><pre><code class="language-js">let x;</code></pre><ol start="3"><li><p>three</p></li></ol>',
    );
  });

  it('renders an unknown block as a plain element, with no `km-` class', () => {
    const type: TextType = { ...plain, name: 'scenes', schema: { blocks: { paragraph: {}, scene: {} } } };
    const engine = new EditorEngine({ textType: type, document: { type: 'doc', content: [{ type: 'scene', content: [{ type: 'text', text: 'INT. ROOM' }] }] } });
    const schema = compileSchema(type);
    const root = document.createElement('div');
    root.appendChild(clipboardSerializer(schema).serializeFragment(schema.nodeFromJSON(engine.getDocument()).content, { document }));
    expect(root.innerHTML).toBe('<div>INT. ROOM</div>');
  });

  it('does not render what a render spec makes unsafe, even past the schema', () => {
    const type: TextType = {
      ...plain,
      name: 'risky',
      schema: {
        blocks: {
          paragraph: {},
          card: { render: { tag: 'section', class: 'card', attrs: { 'onclick': 'x()', 'style': 'color:red', 'href': 'javascript:x', 'title': 'ok', 'id': 'a', 'data-a': 'b' } } },
        },
      },
    };
    const schema = compileSchema(type);
    const root = document.createElement('div');
    root.appendChild(
      clipboardSerializer(schema).serializeFragment(schema.nodeFromJSON({ type: 'doc', content: [{ type: 'card', content: [{ type: 'text', text: 'x' }] }] }).content, {
        document,
      }),
    );
    expect(root.innerHTML).toBe('<section title="ok">x</section>');
  });
});
