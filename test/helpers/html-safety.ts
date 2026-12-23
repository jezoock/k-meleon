// What the HTML type must hold to (KM-12), shared by the unit tests (the parser of the engine, in Node) and the browser
// tests (`DOMParser`): a strict check of what was written, a corpus of attacks and a seeded generator of hostile HTML. The
// check is its own allow-list, written here apart from the rules of the type, so that a rule added by mistake shows.

import { parseMarkup, textContent } from '../../src/core/syntax/markup-parser';
import type { MarkupNode } from '../../src/core/syntax/markup-parser';

/** The elements a written value may hold, and the attributes of each. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  p: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  blockquote: [],
  ul: [],
  ol: ['start'],
  li: [],
  pre: [],
  code: ['class'],
  hr: [],
  br: [],
  strong: [],
  em: [],
  u: [],
  s: [],
  a: ['href', 'title'],
  img: ['src', 'alt', 'title'],
  input: ['type', 'checked', 'disabled'],
};

/** The protocols a URL may resolve to, as the browser resolves it (`new URL()`), against an HTTPS page. */
const PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];

/** Whether the platform resolves a URL to a protocol that is allowed (one it cannot resolve goes nowhere). */
export const resolvesSafely = (url: string): boolean => {
  try {
    return PROTOCOLS.includes(new URL(url, 'https://base.invalid/page').protocol);
  } catch {
    return true;
  }
};

const problemsOfElement = (name: string, attrs: Readonly<Record<string, string>>, parent: string): string[] => {
  const problems: string[] = [];
  const allowed = Object.prototype.hasOwnProperty.call(ALLOWED, name) ? ALLOWED[name] : undefined;
  if (!allowed) return [`element <${name}>`];
  for (const [attr, value] of Object.entries(attrs)) {
    if (!allowed.includes(attr)) problems.push(`attribute ${attr} of <${name}>`);
    else if ((attr === 'href' || attr === 'src') && !resolvesSafely(value)) problems.push(`URL ${JSON.stringify(value)} of <${name}>`);
    else if (attr === 'class' && !(parent === 'pre' && /^language-\S*$/.test(value))) problems.push(`class ${JSON.stringify(value)}`);
  }
  if (name === 'input' && !(attrs.type === 'checkbox' && 'disabled' in attrs && (parent === 'li' || parent === 'p'))) problems.push('an input that is not a task checkbox');
  return problems;
};

/** What a parsed value holds that it may not: elements, attributes and URLs. */
export const treeViolations = (nodes: readonly MarkupNode[], parent = ''): string[] =>
  nodes.flatMap(node => (node.kind === 'text' ? [] : [...problemsOfElement(node.name, node.attrs, parent), ...treeViolations(node.children, node.name)]));

/** A written value, which a `<` in only starts an allowed tag: the text and the attributes of the writer are escaped. */
const RAW = new RegExp(`<(?!/?(?:${Object.keys(ALLOWED).join('|')})[ >])`);

/** What a written value holds that it may not, read with the parser of the engine. */
export const violations = (value: string): string[] => [...(RAW.test(value) ? [`a "<" that starts no allowed tag`] : []), ...treeViolations(parseMarkup(value, false))];

/** The same, read with the platform's HTML parser (in a browser): comments included. */
export const domViolations = (root: Node): string[] => {
  const problems: string[] = [];
  const visit = (node: Node, parent: string) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) {
        problems.push(`node ${child.nodeName}`);
        continue;
      }
      const element = child as Element;
      const name = element.localName;
      const attrs = Object.fromEntries(Array.from(element.attributes, attr => [attr.name, attr.value]));
      if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') problems.push(`foreign element <${name}>`);
      problems.push(...problemsOfElement(name, attrs, parent));
      visit(element, name);
    }
  };
  visit(root, '');
  return problems;
};

/** The text of a written value, its blocks and line breaks not separated. */
export const textOf = (value: string): string =>
  parseMarkup(value, false)
    .map(node => textContent(node))
    .join('');

/** A global that a payload sets when it runs. */
export const PWNED = '__kmPwned';
const run = `window.${PWNED}=1`;

/** An attack: HTML, the texts that must survive it, and those that must not (the content of what is dropped). */
export interface Vector {
  html: string;
  keeps?: readonly string[];
  drops?: readonly string[];
}

const v = (html: string, keeps: readonly string[] = [], drops: readonly string[] = []): Vector => ({ html, keeps, drops });

/** Attacks in the manner of the OWASP filter evasion sheet, mutation XSS and markup smuggling. */
export const XSS_CORPUS: readonly Vector[] = [
  // Event handlers.
  v(`<p>a<img src=x onerror=${run}>b</p>`, ['a', 'b']),
  v(`<img src="x" OnErRoR="${run}">`),
  v(`<img/src=x/onerror=${run}>`),
  v(`<img src=x onerror=&#119;indow.${PWNED}=1>`),
  v(`<p onclick="${run}" onmouseover="${run}">hover</p>`, ['hover']),
  v(`<a href="/ok" onfocus="${run}" autofocus tabindex=1>focus</a>`, ['focus']),
  v(`<details open ontoggle="${run}"><summary>s</summary>d</details>`, ['s', 'd']),
  v(`<video><source onerror="${run}"></video><audio src=x onerror="${run}">fallback</audio>`, ['fallback']),
  v(`<body onload="${run}"><p>body</p>`, ['body']),
  v(`<marquee onstart="${run}">m</marquee>`, ['m']),
  v(`<strong onerror="${run}" style="x" data-x="1" id="i" class="c">s</strong>`, ['s']),
  // Scripts, and what hides them.
  v(`<script>${run}</script><p>after</p>`, ['after'], [PWNED]),
  v(`<SCRIPT SRC=//evil.invalid/x.js></SCRIPT>ok`, ['ok']),
  v(`<scr<script>ipt>${run}</script>ok`, ['ok']),
  v(`<script>a</scripts>${run}</script>ok`, ['ok'], [PWNED]),
  v(`<script type="text/template"><p>in script</p></script>ok`, ['ok'], ['in script']),
  // In `<!--`, a `<script>` takes the next `</script>`: what follows is still the script.
  v(`<script><!--<script></script><img src=x onerror=${run}>--></script>ok`, ['ok'], ['-->']),
  v(`<script>${run}`, [], [PWNED]),
  v(`<<img src=x onerror=${run}>`, ['<']),
  v(`<<script>${run}//<</script>`, ['<'], [PWNED]),
  v(`<noscript><p title="</noscript><img src=x onerror=${run}>">n</p></noscript>`),
  v(`<template><img src=x onerror=${run}><p>in template</p></template>ok`, ['ok'], ['in template']),
  // SVG and MathML, and mutation XSS nesting.
  v(`<svg onload="${run}"></svg>ok`, ['ok']),
  v(`<svg><script>${run}</script><text>in svg</text></svg>ok`, ['ok'], ['in svg', PWNED]),
  v(`<svg><a xlink:href="javascript:${run}"><text>t</text></a></svg>`),
  v(`<svg><animate onbegin=${run} attributeName=x dur=1s>`),
  v(`<math><mtext><table><mglyph><style><img src=x onerror=${run}>`),
  v(`<math><mi xlink:href="javascript:${run}">x</mi></math>ok`, ['ok']),
  v(`<svg></p><style><a id="</style><img src=x onerror=${run}>">`),
  v(`<form><math><mtext></form><form><mglyph><style></math><img src=x onerror=${run}>`),
  v(`<svg><foreignObject><p><img src=x onerror=${run}></p></foreignObject></svg>`),
  v(`<math><annotation-xml encoding="text/html"><iframe srcdoc="<script>${run}</script>"></iframe></annotation-xml></math>`),
  // Links with unsafe URLs, obfuscated.
  v(`<a href="javascript:${run}">plain</a>`, ['plain']),
  v(`<a href="JaVaScRiPt:${run}">case</a>`, ['case']),
  v(`<a href="jav&#x61;script:${run}">hex</a>`, ['hex']),
  v(`<a href="&#106;avascript:${run}">decimal</a>`, ['decimal']),
  v(`<a href="&#0000106avascript:${run}">zeros</a>`, ['zeros']),
  v(`<a href="&#x6A&#x61;va&#x73;cript&colon;${run}">colon</a>`, ['colon']),
  v(`<a href="jav\tascript:${run}">tab</a>`, ['tab']),
  v(`<a href="jav&#x09;ascript:${run}">tab reference</a>`, ['tab reference']),
  v(`<a href="jav&Tab;ascript:${run}">named tab</a>`, ['named tab']),
  v(`<a href="jav&#x0A;ascript&NewLine;:${run}">newline</a>`, ['newline']),
  v(`<a href="jav\nascript:${run}">line</a>`, ['line']),
  v(`<a href="   javascript:${run}">spaces</a>`, ['spaces']),
  v(`<a href="&#14;  javascript:${run}">control</a>`, ['control']),
  v(`<a href="\u0001\u0008javascript:${run}">controls</a>`, ['controls']),
  v(`<a href="java\u0000script:${run}">nul</a>`, ['nul']),
  v(`<a href="java&#0;script:${run}">nul reference</a>`, ['nul reference']),
  v(`<a href="javascript&amp;colon;${run}">twice</a>`, ['twice']),
  v(`<a href="javascript%3A${run}">percent</a>`, ['percent']),
  v(`<a href="vbscript:msgbox(1)">vb</a>`, ['vb']),
  v(`<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data</a>`, ['data']),
  v(`<a href="DATA:text/html,<script>${run}</script>">data markup</a>`, ['data markup']),
  v(`<a href="file:///etc/passwd">file</a>`, ['file']),
  v(`<a href=javascript:${run}>unquoted</a>`, ['unquoted']),
  v(`<a href='javascript:${run}'>single</a>`, ['single']),
  v(`<a href=\`javascript:${run}\`>backtick</a>`, ['backtick']),
  v(`<a href="https://ok.invalid" href="javascript:${run}">double</a>`, ['double']),
  v(`<a href="javascript:${run}" title="t"><img src="javascript:${run}" alt="alt text"></a>`, ['alt text']),
  v(`<img src="data:image/svg+xml,<svg onload=${run}>" alt="svg data">`, ['svg data']),
  v(`<img src="jAvAsCrIpT:${run}" alt="case image">`, ['case image']),
  v(`<img src="x" srcset="javascript:${run} 1x" lowsrc="javascript:${run}" dynsrc="javascript:${run}">`),
  v(`<img """><script>${run}</script>">`, [], [PWNED]),
  v(`<img src=x alt='"><script>${run}</script>'>`),
  v(`<a href="/x" title='"><img src=x onerror=${run}>'>quote</a>`, ['quote']),
  v(`<a href="/x?q=&quot;&gt;&lt;script&gt;${run}&lt;/script&gt;">encoded</a>`, ['encoded']),
  v(`<pre><code class='language-"><img src=x onerror=${run}>'>c</code></pre>`, ['c']),
  // Frames, objects, plugins and documents.
  v(`<iframe srcdoc="<script>${run}</script>">in frame</iframe>ok`, ['ok'], ['in frame']),
  v(`<iframe src="javascript:${run}"></iframe>ok`, ['ok']),
  v(`<frameset onload="${run}"><frame src="javascript:${run}"></frameset>`),
  v(`<object data="javascript:${run}"><p>in object</p></object>ok`, ['ok'], ['in object']),
  v(`<object><p></p>still in object</object>ok`, ['ok'], ['still in object']),
  v(`<embed src="javascript:${run}">ok`, ['ok']),
  v(`<applet code=x>in applet</applet>ok`, ['ok'], ['in applet']),
  v(`<base href="javascript:/x//"><a href="y">relative</a>`, ['relative']),
  v(`<meta http-equiv="refresh" content="0;url=javascript:${run}">ok`, ['ok']),
  v(`<link rel="import" href="//evil.invalid">ok`, ['ok']),
  v(`<title><img src=x onerror=${run}></title>ok`, ['ok']),
  v(`<head><script>${run}</script></head>ok`, ['ok'], [PWNED]),
  v(`<noembed><p>noembed</p></noembed><noframes><p>noframes</p></noframes><xmp><p>xmp</p></xmp>ok`, ['ok'], ['noembed', 'noframes', 'xmp']),
  v(`ok<plaintext></plaintext><img src=x onerror=${run}>`, ['ok'], [PWNED]),
  // Forms.
  v(`<form action="javascript:${run}"><button formaction="javascript:${run}">press</button>ok</form>`, ['ok'], ['press']),
  v(`<isindex type=image src=1 onerror=${run}>`),
  v(`<input autofocus onfocus=${run}><textarea>in textarea</textarea><select><option>in option</option></select>ok`, ['ok'], ['in textarea', 'in option']),
  v(`<ul><li><input type="checkbox" onclick="${run}" checked value=x> task</li></ul>`, ['task']),
  v(`<ul><li><input type="image" src=x onerror=${run}>not a task</li></ul>`, ['not a task']),
  // Styles.
  v(`<style>@import 'javascript:${run}';</style><p>styled</p>`, ['styled'], ['@import']),
  v(`<p style="background:url(javascript:${run})">background</p>`, ['background']),
  v(`<div style="width:expression(${run})">expression</div>`, ['expression']),
  // Comments, declarations and tags that hide tags.
  v(`<!--<img src=x onerror=${run}>-->ok`, ['ok'], [PWNED]),
  v(`<!--><img src=x onerror=${run}>-->ok`, ['ok']),
  v(`<!-- a --!><img src=x onerror=${run}>ok`, ['ok']),
  v(`<![CDATA[<img src=x onerror=${run}>]]>ok`, ['ok']),
  v(`<!--[if gte IE 4]><script>${run}</script><![endif]-->ok`, ['ok'], [PWNED]),
  v(`<?xml-stylesheet href="javascript:${run}"?>ok`, ['ok']),
  v(`</ <img src=x onerror=${run}>ok`, ['ok']),
  v(`<a title="</a><img src=x onerror=${run}>">attribute</a>`, ['attribute']),
  v(`ok <img src=x onerror=${run}`, ['ok']),
  v(`<p>unclosed <b><i><a href="javascript:${run}">deep`, ['unclosed ', 'deep']),
  v(`<img\u0000 src=x onerror=${run}><scr\u0000ipt>${run}</script>`),
  v(`<&#105;mg src=x onerror=${run}>`),
  v(`<img&#32;src=x&#32;onerror=${run}>`),
  v(`&lt;img src=x onerror=${run}&gt;`, ['<img src=x onerror=']),
  v(`<p>&#60;script&#62;${run}&#60;/script&#62;</p>`, ['<script>']),
];

/** A small deterministic generator (mulberry32). */
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ALLOWED_TAGS = Object.keys(ALLOWED).concat('b', 'i', 'del', 'strike');
const OTHER_TAGS = [
  'div',
  'span',
  'font',
  'section',
  'table',
  'tr',
  'td',
  'label',
  'marquee',
  'x-y',
  'script',
  'style',
  'template',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'noscript',
  'noembed',
  'noframes',
  'xmp',
  'plaintext',
  'title',
  'head',
  'body',
  'meta',
  'link',
  'base',
  'form',
  'button',
  'select',
  'option',
  'textarea',
  'svg',
  'math',
  'mtext',
  'mglyph',
  'foreignObject',
  'image',
];
const ATTRIBUTES = [
  'href',
  'src',
  'title',
  'alt',
  'start',
  'class',
  'type',
  'checked',
  'disabled',
  'style',
  'srcdoc',
  'srcset',
  'formaction',
  'xlink:href',
  'data-x',
  'id',
  'onerror',
  'onload',
  'onclick',
  'ONFOCUS',
  'autofocus',
];
const VALUES = [
  'x',
  '/a?b=1&c=2',
  'https://e.invalid/',
  'mailto:a@e.invalid',
  `javascript:${run}`,
  `JAVASCRIPT:${run}`,
  `jav&#x61;script:${run}`,
  `&#106;avascript:${run}`,
  `java\tscript:${run}`,
  `java\u0000script:${run}`,
  `  \njavascript&colon;${run}`,
  `javascript%3a${run}`,
  'data:text/html,<script>1</script>',
  'vbscript:x',
  'language-js',
  'language-"><img',
  'checkbox',
  '3',
  '-2',
  'abc',
  '"><img src=x onerror=1>',
  "'",
  '`',
  '',
  ' a  b ',
];
const TEXTS = [
  'a',
  'word',
  ' ',
  '  ',
  '\n',
  '\t',
  '&',
  '&amp;',
  '&lt;',
  '&gt;',
  '&#13;',
  '&#0;',
  '&nbsp;',
  '&eacute;',
  '&constructor;',
  '<',
  '>',
  '"',
  "'",
  '`',
  '=',
  '/',
  '-->',
  ']]>',
  'é',
  '𝒳',
  '\u0000',
  run,
];
const NOISE = ['<', '>', '"', "'", '/', '=', '!', '?', ' ', '-', '<!--', '-->', '<![CDATA[', '</', '&#', '\u0000', '\r\n'];

/** `count` pieces of hostile HTML: trees of allowed and forbidden tags and attributes, some of them broken. */
export const fuzzCases = (seed: number, count: number): string[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const some = <T>(max: number, make: () => T): T[] => Array.from({ length: Math.floor(next() * (max + 1)) }, make);
  const attribute = () => {
    const name = pick(ATTRIBUTES);
    const value = pick(VALUES);
    const roll = next();
    if (roll < 0.1) return ` ${name}`;
    if (roll < 0.25) return ` ${name}=${value}`;
    if (roll < 0.4) return ` ${name}='${value}'`;
    return `${roll < 0.45 ? '/' : ' '}${name}="${value}"`;
  };
  const node = (depth: number): string => {
    if (depth > 4 || next() < 0.3) return pick(TEXTS);
    const tag = next() < 0.65 ? pick(ALLOWED_TAGS) : pick(OTHER_TAGS);
    const name = next() < 0.1 ? tag.toUpperCase() : tag;
    const content = some(4, () => node(depth + 1)).join('');
    return `<${name}${some(3, attribute).join('')}>${content}${next() < 0.85 ? `</${name}>` : ''}`;
  };
  return Array.from({ length: count }, () => {
    let html = some(5, () => node(0)).join('');
    // Some are broken: characters taken out, and noise put in, anywhere.
    if (next() < 0.35) {
      for (let edits = 1 + Math.floor(next() * 4); edits > 0; edits--) {
        const at = Math.floor(next() * (html.length + 1));
        html = next() < 0.5 ? html.slice(0, at) + html.slice(at + 1) : html.slice(0, at) + pick(NOISE) + html.slice(at);
      }
    }
    return html;
  });
};
