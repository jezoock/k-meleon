// Compiles the schema of a text type (src/core/schema.ts) into a ProseMirror schema: content expressions are passed as
// they are (ProseMirror's grammar, ADR 0001), attributes get their defaults and validation, and nodes render from their
// `RenderSpec`, or the default rendering of the standard vocabulary.

import { Schema } from 'prosemirror-model';
import type { AttributeSpec, DOMOutputSpec, MarkSpec as PmMarkSpec, Mark, Node, NodeSpec, ParseRule, TagParseRule } from 'prosemirror-model';
import type { AttrSpec, Attrs, BlockSpec, MarkSpec, RenderSpec, TextType, TextTypeSchema } from '../core';
import { attrSpecsOf, attrValueProblem, firstToken, formatterOf, lineValue, withFormats } from '../core/attrs';
import { ENTITY, entityAttrProblem, isEntity, normalizeEntity } from '../core/entity';
import { checkSchema, defaultBlockOf, fillTemplate } from '../core/format';
import { listStart } from '../core/list-start';
import { hasPlaceholder, isDangerousTag, isSafeRenderedAttribute, isTagName, safeTag } from '../core/render';
import { isSafeUrl } from '../core/url';
import { SOFT_BREAK } from '../core/vocabulary';

type AttrSpecs = Readonly<Record<string, AttrSpec>> | undefined;

/** The default rendering of the standard vocabulary: an element, and the tags it is read from (a paste of HTML). */
interface DefaultRendering {
  toDOM: (attrs: Attrs) => DOMOutputSpec;
  parse: ParseRule[];
}

/** The blocks of the standard vocabulary that keep their type when they are pasted into another block (ProseMirror's `defining`). */
const DEFINING_BLOCKS: ReadonlySet<string> = new Set(['heading', 'blockquote', 'bulletList', 'orderedList', 'listItem']);

const looseness = (attrs: Attrs): Record<string, string> => (attrs.tight === false ? { 'data-km-loose': '' } : {});
const tightnessOf = (dom: unknown): { tight: boolean } => ({ tight: !(dom as HTMLElement).hasAttribute('data-km-loose') });

/** The classes of a task list item: the item, its checkbox, and the element that holds its content. */
export const TASK_ITEM = { item: 'km-task-item', checkbox: 'km-task-checkbox', content: 'km-task-content' };

/**
 * A list item: a task (`checked` `true` or `false`) with a checkbox before its content, else a plain one. The checkbox of a
 * rendering cannot be used (as GFM renders it); the one of the rich view is made by `taskItemViews()`.
 */
const listItemDOM = (attrs: Attrs): DOMOutputSpec => {
  if (typeof attrs.checked !== 'boolean') return ['li', 0];
  const box = { class: TASK_ITEM.checkbox, type: 'checkbox', disabled: '', ...(attrs.checked ? { checked: '' } : {}) };
  return ['li', { class: TASK_ITEM.item }, ['input', box], ['div', { class: TASK_ITEM.content }, 0]];
};

/** The checkbox a list item starts with: its own, or that of its first paragraph (GFM's loose task lists). */
const checkedOf = (dom: unknown): { checked: boolean | null } => {
  let first = (dom as HTMLElement).firstElementChild;
  if (first?.localName === 'p') first = first.firstElementChild;
  return { checked: first?.localName === 'input' && first.getAttribute('type') === 'checkbox' ? first.hasAttribute('checked') : null };
};

const headingTags = [1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, attrs: { level } }));

const blockRenderings: Record<string, DefaultRendering> = {
  paragraph: { toDOM: () => ['p', 0], parse: [{ tag: 'p' }] },
  heading: { toDOM: attrs => [`h${attrs.level ?? 1}`, 0], parse: headingTags },
  blockquote: { toDOM: () => ['blockquote', 0], parse: [{ tag: 'blockquote' }] },
  // `data-km-loose`: the items of a loose list (`tight` false) are spaced apart, by the theme and through the clipboard.
  bulletList: { toDOM: attrs => ['ul', looseness(attrs), 0], parse: [{ tag: 'ul', getAttrs: tightnessOf }] },
  orderedList: {
    toDOM: attrs => ['ol', { ...looseness(attrs), ...(attrs.start === undefined || listStart(attrs.start) === 1 ? {} : { start: String(listStart(attrs.start)) }) }, 0],
    parse: [{ tag: 'ol', getAttrs: dom => ({ ...tightnessOf(dom), start: listStart((dom as HTMLElement).getAttribute('start') ?? 1) }) }],
  },
  listItem: { toDOM: listItemDOM, parse: [{ tag: 'li', getAttrs: checkedOf }] },
  codeBlock: {
    // The language is a token (`attrSpecsOf()`), and is checked again where it becomes a class (defence in depth). The rest of
    // a fence's info string (`info`) is only a data attribute, so that a copy keeps it: never a class, a style or text.
    toDOM: attrs => {
      const language = firstToken(attrs.language);
      const info = lineValue(attrs.info);
      return ['pre', info ? { 'data-km-info': info } : {}, ['code', language ? { class: `language-${language}` } : {}, 0]];
    },
    // The language comes back from `<pre><code class="language-js">` and `info` from `data-km-info`, as the copy writes them.
    parse: [
      {
        tag: 'pre',
        preserveWhitespace: 'full',
        getAttrs: dom => {
          const language = /(?:^|\s)language-([\w+#.-]+)/.exec((dom as HTMLElement).querySelector?.('code')?.getAttribute('class') ?? '')?.[1];
          const info = (dom as HTMLElement).getAttribute('data-km-info');
          return language || info !== null ? { ...(language ? { language } : {}), ...(info !== null ? { info } : {}) } : null;
        },
      },
    ],
  },
  horizontalRule: { toDOM: () => ['hr'], parse: [{ tag: 'hr' }] },
};

/**
 * Styles that mark text in pasted HTML (Google Docs, Word and web pages style with `<span style="…">`): `font-weight: 700`,
 * `font-style: italic`, `text-decoration: line-through`. A `font-weight: normal` ends bold (Google Docs wraps everything in
 * `<b style="font-weight:normal">`, which is not bold).
 */
const BOLD_WEIGHT = /^(bold(er)?|[5-9]\d{2,})$/;
const styleOf = (dom: unknown) => (dom as HTMLElement).style;

const markRenderings: Record<string, DefaultRendering> = {
  bold: {
    toDOM: () => ['strong', 0],
    parse: [
      { tag: 'strong' },
      { tag: 'b', getAttrs: dom => styleOf(dom)?.fontWeight !== 'normal' && null },
      { style: 'font-weight=normal', clearMark: mark => mark.type.name === 'bold' },
      { style: 'font-weight=400', clearMark: mark => mark.type.name === 'bold' },
      { style: 'font-weight', getAttrs: value => BOLD_WEIGHT.test(String(value)) && null },
    ],
  },
  italic: {
    toDOM: () => ['em', 0],
    parse: [
      { tag: 'em' },
      { tag: 'i', getAttrs: dom => styleOf(dom)?.fontStyle !== 'normal' && null },
      { style: 'font-style=italic' },
      { style: 'font-style=normal', clearMark: mark => mark.type.name === 'italic' },
    ],
  },
  underline: { toDOM: () => ['u', 0], parse: [{ tag: 'u' }] },
  strike: {
    toDOM: () => ['s', 0],
    parse: [
      { tag: 's' },
      { tag: 'del' },
      { tag: 'strike' },
      { style: 'text-decoration', getAttrs: value => /\bline-through\b/.test(String(value)) && null },
      { style: 'text-decoration-line', getAttrs: value => /\bline-through\b/.test(String(value)) && null },
    ],
  },
  code: { toDOM: () => ['code', 0], parse: [{ tag: 'code' }] },
  link: {
    // A URL that is not safe is not rendered, even if one got past the checks of the schema (defence in depth).
    toDOM: attrs => ['a', { ...(isSafeUrl(String(attrs.href ?? '')) ? { href: String(attrs.href ?? '') } : {}), ...(attrs.title ? { title: String(attrs.title) } : {}) }, 0],
    parse: [{ tag: 'a[href]', getAttrs: dom => ({ href: (dom as HTMLElement).getAttribute('href'), title: (dom as HTMLElement).getAttribute('title') }) }],
  },
};

const atomRenderings: Record<string, DefaultRendering> = {
  hardBreak: { toDOM: () => ['br'], parse: [{ tag: 'br' }] },
  // A span around the line end: the rich view shows the line, and a theme can mark it apart from a hard break.
  softBreak: { toDOM: () => ['span', { 'class': 'km-soft-break', 'data-km-soft-break': '' }, ['br']], parse: [{ tag: 'span[data-km-soft-break]' }] },
  image: {
    toDOM: attrs => [
      'img',
      {
        ...(isSafeUrl(String(attrs.src ?? '')) ? { src: String(attrs.src ?? '') } : {}),
        ...(attrs.alt ? { alt: String(attrs.alt) } : {}),
        ...(attrs.title ? { title: String(attrs.title) } : {}),
      },
    ],
    parse: [
      {
        tag: 'img[src]',
        getAttrs: dom => ({ src: (dom as HTMLElement).getAttribute('src'), alt: (dom as HTMLElement).getAttribute('alt'), title: (dom as HTMLElement).getAttribute('title') }),
      },
    ],
  },
  // The class is the theme's (copy drops it); the two data attributes are what a paste reads back, and nothing else. A span
  // that is not a valid entity (src/core/entity.ts) is read as its text.
  entity: {
    toDOM: attrs => ['span', { 'class': 'km-entity', 'data-km-entity': String(attrs.kind), 'data-id': String(attrs.id) }, String(attrs.label)],
    parse: [
      {
        tag: 'span[data-km-entity]',
        getAttrs: dom => {
          const attrs = normalizeEntity({
            kind: (dom as HTMLElement).getAttribute('data-km-entity'),
            id: (dom as HTMLElement).getAttribute('data-id') ?? '',
            label: (dom as HTMLElement).textContent ?? '',
          });
          return isEntity(attrs) ? attrs : false;
        },
      },
    ],
  },
};

/** The ProseMirror attribute specs of k-meleon attribute specs: the default, and a check of the type and values. */
const compileAttrs = (attrs: AttrSpecs): Record<string, AttributeSpec> | undefined => {
  if (!attrs) return undefined;
  return Object.fromEntries(
    Object.entries(attrs).map(([name, spec]) => {
      const compiled: AttributeSpec = {};
      if ('default' in spec) compiled.default = spec.default;
      // Whatever creates a node or a mark (a document, a command, a paste) meets this: a URL that is not safe cannot be one.
      compiled.validate = (value: unknown) => {
        const problem = attrValueProblem(spec, value);
        if (problem) throw new RangeError(`attribute "${name}" ${problem}`);
      };
      return [name, compiled];
    }),
  );
};

/**
 * The attributes of a rendering: the `attrs` of a render spec, filled with the node's. Never an event handler, `srcdoc` or
 * `formaction`; a URL (`href`, `src`…) only when it is safe; `style` only when it is fixed (not filled from an attribute).
 */
const renderAttrs = (spec: RenderSpec, attrs: Attrs): Record<string, string> => {
  const dom: Record<string, string> = {};
  for (const [name, template] of Object.entries(spec.attrs ?? {})) {
    const value = fillTemplate(template, attrs);
    if (isSafeRenderedAttribute(name, value, hasPlaceholder(template))) dom[name] = value;
  }
  if (spec.class) dom.class = fillTemplate(spec.class, attrs);
  return dom;
};

/** The element of a render spec for a node: its tag, which when filled from attributes must be a safe element, else a `div` or a `span`. */
const renderTag = (spec: RenderSpec, attrs: Attrs, fallback: 'div' | 'span'): string =>
  hasPlaceholder(spec.tag) ? safeTag(fillTemplate(spec.tag, attrs), fallback) : isTagName(spec.tag.toLowerCase()) && !isDangerousTag(spec.tag) ? spec.tag.toLowerCase() : fallback;

/** The parse rule of a render spec: its tag and classes when they have no placeholder, and the attributes written `{name}`. */
const renderParseRule = (spec: RenderSpec): TagParseRule[] => {
  const hasPlaceholder = (template: string) => /\{[A-Za-z][\w-]*\}/.test(template);
  if (hasPlaceholder(spec.tag) || (spec.class && hasPlaceholder(spec.class))) return [];
  const classes = (spec.class ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map(name => `.${name}`)
    .join('');
  const read = Object.entries(spec.attrs ?? {})
    .map(([domName, template]) => [domName, /^\{([A-Za-z][\w-]*)\}$/.exec(template)?.[1]] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1]);
  return [
    {
      tag: `${spec.tag}${classes}`,
      getAttrs: dom =>
        Object.fromEntries(
          read.filter(([domName]) => (dom as HTMLElement).hasAttribute(domName)).map(([domName, attr]) => [attr, (dom as HTMLElement).getAttribute(domName)]),
        ) as Attrs,
    },
  ];
};

/** How a node or mark renders and is read: its render spec, else the default of the standard vocabulary, else a `div`/`span` with `km-<kind>-<name>`. */
const rendering = (kind: 'block' | 'mark' | 'atom', name: string, spec: RenderSpec | undefined, leaf: boolean): DefaultRendering => {
  if (spec) {
    return {
      toDOM: attrs => {
        const tag = renderTag(spec, attrs, kind === 'block' ? 'div' : 'span');
        return leaf ? [tag, renderAttrs(spec, attrs)] : [tag, renderAttrs(spec, attrs), 0];
      },
      parse: renderParseRule(spec),
    };
  }
  const standard = (kind === 'block' ? blockRenderings : kind === 'mark' ? markRenderings : atomRenderings)[name];
  if (standard) return standard;
  const tag = kind === 'block' ? 'div' : 'span';
  const className = `km-${kind}-${name}`;
  return { toDOM: () => (leaf ? [tag, { class: className }] : [tag, { class: className }, 0]), parse: [{ tag: `${tag}.${className}` }] };
};

/**
 * Parse rules that read nothing unsafe: a rule whose attributes (read from the DOM) do not pass the attribute specs does not
 * apply, as for ProseMirror a `getAttrs` that returns `false` (a link with a `javascript:` URL is read as its text). A token
 * is cut to its first one, and a line made one.
 */
const guardParse = <R extends ParseRule>(rules: readonly R[], specs: AttrSpecs): R[] => {
  const urls = Object.entries(specs ?? {}).flatMap(([name, spec]) => (spec.format === 'url' ? [name] : []));
  const formats = Object.values(specs ?? {}).some(formatterOf);
  return rules.map(rule => {
    const getAttrs = (rule as { getAttrs?: (node: HTMLElement) => Attrs | false | null }).getAttrs;
    if (!getAttrs || !(urls.length || formats)) return rule;
    return {
      ...rule,
      getAttrs: (node: HTMLElement) => {
        const read = getAttrs(node);
        const attrs = read && withFormats(specs, read);
        return attrs && urls.some(name => attrs[name] !== undefined && attrs[name] !== null && !isSafeUrl(attrs[name])) ? false : attrs;
      },
    } as R;
  });
};

/** The marks of a textblock, as ProseMirror writes them: `''` for none, `'_'` for all. */
const allowedMarks = (marks: BlockSpec['marks']): string | undefined => (marks === 'none' ? '' : marks === 'all' || marks === undefined ? undefined : marks.join(' '));

const compileBlock = (name: string, spec: BlockSpec): NodeSpec => {
  const attrs = attrSpecsOf('blocks', name, spec.attrs);
  // A code block holds raw text: no atoms, its line ends are text (a hard break becomes one when a block becomes code).
  const content = spec.content ?? (spec.code ? 'text*' : 'inline*');
  const leaf = content === '';
  const render = rendering('block', name, spec.render, leaf);
  const node: NodeSpec = {
    group: ['block', ...(spec.groups ?? [])].join(' '),
    attrs: compileAttrs(attrs),
    // The specs, for what gives attributes to a node: `toEngineDocument()` and the input rules make its tokens and lines.
    kmAttrs: attrs,
    toDOM: (node: Node) => render.toDOM(node.attrs),
    parseDOM: guardParse(render.parse, attrs) as TagParseRule[],
  };
  if (!leaf) node.content = content;
  const marks = spec.code ? '' : allowedMarks(spec.marks);
  if (marks !== undefined) node.marks = marks;
  if (spec.code) Object.assign(node, { code: true, defining: true });
  // A heading, a quote, a list or a list item pasted at the start of a paragraph stays one (it does not merge into the paragraph).
  else if (DEFINING_BLOCKS.has(name)) node.defining = true;
  return node;
};

const compileMark = (name: string, spec: MarkSpec): PmMarkSpec => {
  const render = rendering('mark', name, spec.render, false);
  return {
    attrs: compileAttrs(spec.attrs),
    kmAttrs: spec.attrs,
    // A mark excludes itself, and the marks it names.
    excludes: spec.excludes === 'all' ? '_' : [name, ...(spec.excludes ?? [])].join(' '),
    inclusive: spec.inclusive ?? true,
    // Inline code: input rules do not fire in it.
    ...(spec.excludes === 'all' ? { code: true } : {}),
    toDOM: (mark: Mark) => render.toDOM(mark.attrs),
    parseDOM: guardParse(render.parse, spec.attrs),
  };
};

/** The attribute specs of an entity: those of its type, each value checked as an entity's too (src/core/entity.ts). */
const entityAttrs = (attrs: Record<string, AttributeSpec> | undefined): Record<string, AttributeSpec> | undefined =>
  attrs &&
  Object.fromEntries(
    Object.entries(attrs).map(([name, spec]) => [
      name,
      {
        ...spec,
        validate: (value: unknown) => {
          (spec.validate as ((value: unknown) => void) | undefined)?.(value);
          const problem = entityAttrProblem(name, value);
          if (problem) throw new RangeError(`attribute "${name}" of an entity ${problem}`);
        },
      },
    ]),
  );

const compileAtom = (name: string, spec: NonNullable<TextTypeSchema['atoms']>[string]): NodeSpec => {
  const render = rendering('atom', name, spec.render, true);
  const attrs = compileAttrs(spec.attrs);
  return {
    inline: true,
    group: 'inline',
    atom: true,
    // The arrow keys go over a soft break as over a line end of text: it is never selected as a thing of its own.
    selectable: name !== SOFT_BREAK,
    attrs: name === ENTITY ? entityAttrs(attrs) : attrs,
    kmAttrs: spec.attrs,
    toDOM: (node: Node) => render.toDOM(node.attrs),
    parseDOM: guardParse(render.parse, spec.attrs) as TagParseRule[],
    leafText: (node: Node) => (spec.text === undefined ? '' : fillTemplate(spec.text, node.attrs as Attrs)),
    // Its text template: what an atom with attributes the schema does not allow becomes (`toEngineDocument()`).
    kmText: spec.text,
  };
};

/** Compiles the schema of a text type. The `defaultBlock` of its syntax comes first, so it is the block ProseMirror fills with. */
export const compileSchema = (type: TextType): Schema => {
  // A render spec that is not safe fails here, as in `checkSchema()`, which `<km-editor>` runs when it loads a type.
  checkSchema(type);
  const { blocks, marks = {}, atoms = {}, content = 'block+' } = type.schema;
  const defaultBlock = defaultBlockOf(type);
  const blockNames = [defaultBlock, ...Object.keys(blocks).filter(name => name !== defaultBlock)].filter(name => name in blocks);
  if (!blockNames.includes(defaultBlock)) throw new RangeError(`The text type "${type.name}" has no block "${defaultBlock}" (its default block).`);

  const nodes: Record<string, NodeSpec> = { doc: { content } };
  for (const name of blockNames) nodes[name] = compileBlock(name, blocks[name]);
  nodes.text = { group: 'inline' };
  for (const [name, spec] of Object.entries(atoms)) nodes[name] = compileAtom(name, spec);
  // The atom that is a line break (its text is a line end): a code block's line ends become it when the block changes
  // type (`setBlock`), and back.
  const lineBreak = Object.entries(atoms).find(([, spec]) => spec.text === '\n' && !spec.attrs)?.[0];
  if (lineBreak) nodes[lineBreak].linebreakReplacement = true;

  return new Schema({ nodes, marks: Object.fromEntries(Object.entries(marks).map(([name, spec]) => [name, compileMark(name, spec)])), topNode: 'doc' });
};
