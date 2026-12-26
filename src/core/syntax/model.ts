// The schema of a text type as the syntax engine needs it, without an engine: its nodes, their attributes and content,
// its marks, and `fitDocument()`, which turns whatever a reader built (a draft) into a document the schema allows, in the
// canonical JSON form (the one `<km-editor>` gives with `getDocument()`). Readers can be lenient: this is where content
// that does not fit becomes text, the default block, or the closest valid structure.

import { attrSpecsOf, formatterOf } from '../attrs';
import type { AttrSpec, Attrs, JsonValue, KmDocument, KmElementNode, KmMark, KmNode, KmTextNode, TextType } from '../index';
import { ENTITY, MAX_ENTITY_LABEL_SOURCE, entityAttrProblem, isEntity, normalizeEntity } from '../entity';
import { SOFT_BREAK } from '../vocabulary';
import { ContentMatcher } from './content';
import type { ContentState } from './content';

/** How deep blocks are nested when fitted: deeper ones are taken out of what holds them (`fitDocument`). */
export const FIT_DEPTH = 256;

/** A node as a reader builds it: any name, attributes as read (strings), inline and block content mixed, marks in any order. */
export interface Draft {
  type: string;
  attrs?: Readonly<Record<string, JsonValue | undefined>>;
  content?: Draft[];
  text?: string;
  marks?: readonly KmMark[];
}

/** A block of the schema. */
export interface BlockInfo {
  name: string;
  attrs: Readonly<Record<string, AttrSpec>>;
  /** Its content; `null` for a leaf (`content: ''`). */
  content: ContentMatcher | null;
  /** Inline content (text and atoms). */
  textblock: boolean;
  /** Raw text: no marks, whitespace kept. */
  code: boolean;
  /** The marks it allows; `null`: all. */
  marks: ReadonlySet<string> | null;
}

/** An inline atom of the schema. */
export interface AtomInfo {
  name: string;
  attrs: Readonly<Record<string, AttrSpec>>;
  /** Its plain text template (`AtomSpec.text`). */
  text?: string;
  /** What its attributes must be besides their specs: those of a valid entity, for the standard `entity` (src/core/entity.ts). */
  valid?: (attrs: Attrs) => boolean;
  /** Whether one attribute can be one of a valid atom: read before its text is, which costs more (the mapped attributes of a tag). */
  validAttr?: (name: string, value: unknown) => boolean;
  /** What its attributes are once read (a label wrapped over lines made one line), before they are checked. */
  normalize?: <T extends Readonly<Record<string, unknown>>>(attrs: T) => T;
  /** The most characters of an element's text read as one of its attributes: past it, the text is too long (and not read further). */
  textLimit?: number;
}

/** A mark of the schema. */
export interface MarkInfo {
  name: string;
  rank: number;
  attrs: Readonly<Record<string, AttrSpec>>;
  /** `'all'`, or the names it excludes besides itself. */
  excludes: 'all' | ReadonlySet<string>;
}

/** What the standard `entity` atom must be (src/core/entity.ts). */
const ENTITY_INFO: Pick<AtomInfo, 'valid' | 'validAttr' | 'normalize' | 'textLimit'> = {
  valid: isEntity,
  validAttr: (name, value) => entityAttrProblem(name, value) === undefined,
  normalize: normalizeEntity,
  textLimit: MAX_ENTITY_LABEL_SOURCE,
};

const INVALID = Symbol('invalid');

const NO_MARKS: readonly KmMark[] = [];

/** A value of an attribute, as its spec types it: a string read from a source becomes a number, a boolean, JSON. */
const coerce = (value: JsonValue | undefined, spec: AttrSpec): JsonValue | typeof INVALID => {
  if (value === undefined) return INVALID;
  let result: JsonValue | typeof INVALID = value;
  if (value === null) result = spec.default === null ? null : INVALID;
  else if (spec.type === 'string') result = typeof value === 'string' ? value : typeof value === 'object' ? INVALID : String(value);
  else if (spec.type === 'number') {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    result = Number.isFinite(number) ? number : INVALID;
  } else if (spec.type === 'boolean') result = typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : INVALID;
  else if (spec.type === 'json' && typeof value === 'string') {
    try {
      result = JSON.parse(value) as JsonValue;
    } catch {
      result = value;
    }
  }
  // A token attribute (a language) is cut to its first token, a line is made one; there is none where that gives nothing.
  const format = formatterOf(spec);
  if (format && typeof result === 'string') result = format(result) ?? INVALID;
  if (result !== INVALID && result !== null && spec.values && !spec.values.some(allowed => JSON.stringify(allowed) === JSON.stringify(result))) return INVALID;
  return result;
};

/** Whether a content holds text and atoms only: what makes its block a textblock. */
export const holdsInline = (content: ContentMatcher, atoms: object): boolean =>
  [...content.alphabet].every(child => child === 'text' || Object.prototype.hasOwnProperty.call(atoms, child));

/** The schema model of a text type, built once per type. */
export class SchemaModel {
  readonly type: TextType;
  readonly blocks = new Map<string, BlockInfo>();
  readonly atoms = new Map<string, AtomInfo>();
  readonly marks = new Map<string, MarkInfo>();
  readonly defaultBlock: string;
  readonly doc: ContentMatcher;
  private readonly groups = new Map<string, string[]>();

  constructor(type: TextType, defaultBlock: string) {
    this.type = type;
    this.defaultBlock = defaultBlock;
    const { blocks, marks = {}, atoms = {} } = type.schema;
    // The default block first, as the engine's schema has it: it is the block content is filled with.
    const blockNames = [defaultBlock, ...Object.keys(blocks).filter(name => name !== defaultBlock)].filter(name => name in blocks);
    const atomNames = Object.keys(atoms);
    this.groups.set('block', blockNames);
    this.groups.set('inline', ['text', ...atomNames]);
    for (const name of blockNames) for (const group of blocks[name].groups ?? []) this.groups.set(group, [...(this.groups.get(group) ?? []), name]);
    const order = [...blockNames, 'text', ...atomNames];
    const names = { resolve: (name: string) => this.groups.get(name) ?? (order.includes(name) ? [name] : []) };
    for (const name of blockNames) {
      const spec = blocks[name];
      // As the engine's schema has it: a code block holds text only (atoms are not code).
      const expression = spec.content ?? (spec.code ? 'text*' : 'inline*');
      const content = expression.trim() === '' ? null : new ContentMatcher(expression, names, order);
      const textblock = !!content && holdsInline(content, atoms);
      const code = !!spec.code;
      const allowed = code ? new Set<string>() : spec.marks === 'none' ? new Set<string>() : spec.marks === 'all' || spec.marks === undefined ? null : new Set(spec.marks);
      this.blocks.set(name, { name, attrs: attrSpecsOf('blocks', name, spec.attrs) ?? {}, content, textblock, code, marks: allowed });
    }
    for (const name of atomNames) this.atoms.set(name, { name, attrs: atoms[name].attrs ?? {}, text: atoms[name].text, ...(name === ENTITY ? ENTITY_INFO : {}) });
    Object.entries(marks).forEach(([name, spec], rank) =>
      this.marks.set(name, { name, rank, attrs: spec.attrs ?? {}, excludes: spec.excludes === 'all' ? 'all' : new Set(spec.excludes ?? []) }),
    );
    this.doc = new ContentMatcher(type.schema.content ?? 'block+', names, order);
  }

  /** The attributes of a node or mark, typed, with their defaults; `null` when one is missing or invalid and has no default. */
  attrs(specs: Readonly<Record<string, AttrSpec>>, raw: Draft['attrs']): Attrs | null {
    const result: Record<string, JsonValue> = {};
    for (const [name, spec] of Object.entries(specs)) {
      const value = coerce(raw?.[name], spec);
      if (value !== INVALID) result[name] = value;
      else if ('default' in spec) result[name] = spec.default as JsonValue;
      else return null;
    }
    return result;
  }

  /** The attributes of an atom, as `attrs()` gives them, and `null` too where the atom does not hold them (an entity whose id is too long). */
  atomAttrs(info: AtomInfo, raw: Draft['attrs']): Attrs | null {
    const attrs = this.attrs(info.attrs, raw && info.normalize ? info.normalize(raw) : raw);
    return attrs && (!info.valid || info.valid(attrs)) ? attrs : null;
  }

  /**
   * Whether attributes read from a source are all valid for a node or mark (no default stands in for an invalid one, but for
   * a token or a line: a code block whose language is none is still a code block).
   */
  validAttrs(specs: Readonly<Record<string, AttrSpec>>, raw: Readonly<Record<string, JsonValue | undefined>>): boolean {
    return Object.entries(raw).every(([name, value]) => specs[name] !== undefined && (formatterOf(specs[name]) !== undefined || coerce(value, specs[name]) !== INVALID));
  }

  /** Whether a block can be created with no attributes given (every attribute has a default). */
  creatable = (name: string): boolean => {
    const info = this.blocks.get(name);
    return !!info && Object.values(info.attrs).every(spec => 'default' in spec);
  };

  /** Whether mark `a` excludes mark `b` (a mark always excludes itself). */
  excludes(a: string, b: string): boolean {
    const info = this.marks.get(a);
    return a === b || (!!info && (info.excludes === 'all' || info.excludes.has(b)));
  }

  /** Adds a mark to a set, as the engine does: in schema order; a mark it excludes is replaced, one that excludes it wins. */
  addMark(set: readonly KmMark[], mark: KmMark): KmMark[] {
    const rank = this.marks.get(mark.type)?.rank ?? Infinity;
    let copy: KmMark[] | undefined;
    let placed = false;
    for (let i = 0; i < set.length; i++) {
      const other = set[i];
      if (other.type === mark.type && JSON.stringify(other.attrs ?? null) === JSON.stringify(mark.attrs ?? null)) return [...set];
      if (this.excludes(mark.type, other.type)) {
        copy ??= set.slice(0, i);
      } else if (this.excludes(other.type, mark.type)) {
        return [...set];
      } else {
        if (!placed && (this.marks.get(other.type)?.rank ?? Infinity) > rank) {
          copy ??= set.slice(0, i);
          copy.push(mark);
          placed = true;
        }
        copy?.push(other);
      }
    }
    copy ??= set.slice();
    if (!placed) copy.push(mark);
    return copy;
  }

  /** A mark in its canonical form (attributes typed, with defaults), or `null` when the schema has no such valid mark. */
  mark(json: KmMark): KmMark | null {
    const info = this.marks.get(json.type);
    if (!info) return null;
    const attrs = this.attrs(info.attrs, json.attrs);
    if (!attrs) return null;
    return Object.keys(info.attrs).length ? { type: json.type, attrs } : { type: json.type };
  }

  /** The canonical set of marks a block allows, from marks given outermost first. */
  markSet(marks: readonly KmMark[] | undefined, block: BlockInfo): KmMark[] {
    let set: KmMark[] = [];
    for (const json of marks ?? []) {
      if (block.marks && !block.marks.has(json.type)) continue;
      const mark = this.mark(json);
      if (mark) set = this.addMark(set, mark);
    }
    return set;
  }

  // Fitting drafts to the schema

  /** A document the schema allows, in the canonical form, from a draft (a document, or content a reader built). */
  fitDocument(draft: Draft | KmDocument): KmDocument {
    const content = this.fitContent(this.doc.start, this.capDepth(((draft as Draft).content ?? []) as Draft[], 0), 0);
    return { type: 'doc', content };
  }

  /**
   * A block of a document as `fitDocument()` fits it when it fits on its own: a block of the schema, with attributes it
   * allows (its content fitted, nested no deeper than `FIT_DEPTH`). `null` when fitting it depends on what is around it (it
   * is inline content, or not a valid block, which the document would unwrap or merge with its neighbours). Whether it may
   * be where it is in the document is the caller's to check (`doc.start.step()`).
   */
  fitTopBlock(draft: Draft): KmElementNode | null {
    if (this.isInline(draft)) return null;
    const [capped] = this.capDepth([draft], 0);
    const info = this.blocks.get(capped.type);
    return info ? this.fitBlock(info, capped, 0) : null;
  }

  /**
   * Drafts with the blocks nested deeper than `FIT_DEPTH` taken out of what holds them: the blocks that hold no blocks,
   * in order, in their place. Fitting then never nests deeper (no syntax writes that deep: writers flatten earlier).
   */
  private capDepth(drafts: Draft[], depth: number): Draft[] {
    const holdsBlocks = (draft: Draft) => !!draft.content?.some(child => !this.isInline(child));
    if (depth < FIT_DEPTH) {
      let capped: Draft[] | undefined;
      drafts.forEach((draft, index) => {
        if (!holdsBlocks(draft)) return;
        const content = this.capDepth(draft.content as Draft[], depth + 1);
        if (content === draft.content) return;
        capped ??= drafts.slice();
        capped[index] = { ...draft, content };
      });
      return capped ?? drafts;
    }
    if (!drafts.some(holdsBlocks)) return drafts;
    // Iteratively: there is no limit to how deep a document given to write is.
    const flat: Draft[] = [];
    const pending = drafts.slice().reverse();
    while (pending.length) {
      const draft = pending.pop() as Draft;
      if (!holdsBlocks(draft)) flat.push(draft);
      else for (let i = (draft.content as Draft[]).length - 1; i >= 0; i--) pending.push((draft.content as Draft[])[i]);
    }
    return flat;
  }

  /** The text of a draft: its text, its children's, an atom's text template (a node without text: nothing). */
  textOf(draft: Draft): string {
    // Iteratively: a draft can be nested deeper than the stack allows (a document given to write).
    let out = '';
    const pending: Draft[] = [draft];
    while (pending.length) {
      const next = pending.pop() as Draft;
      const atom = this.isText(next) ? undefined : this.atoms.get(next.type);
      if (this.isText(next)) out += next.text ?? '';
      else if (atom) out += atom.text === undefined ? (typeof next.attrs?.label === 'string' ? next.attrs.label : '') : fillText(atom.text, next.attrs);
      else for (let i = (next.content?.length ?? 0) - 1; i >= 0; i--) pending.push((next.content as Draft[])[i]);
    }
    return out;
  }

  /** Whether a draft is a text node (a schema may name a block `text`: then a text node is one with text). */
  private isText(draft: Draft): boolean {
    return draft.type === 'text' && (typeof draft.text === 'string' || !this.blocks.has('text'));
  }

  private isInline(draft: Draft): boolean {
    return this.isText(draft) || this.atoms.has(draft.type);
  }

  /** A valid block from a draft of a known block, or `null` when it cannot be one (attributes it does not allow). */
  private fitBlock(info: BlockInfo, draft: Draft, depth: number): KmElementNode | null {
    const attrs = this.attrs(info.attrs, draft.attrs);
    if (!attrs) return null;
    const node: KmElementNode = { type: info.name };
    if (Object.keys(info.attrs).length) node.attrs = attrs;
    if (!info.content) return node;
    const content = info.textblock ? this.fitInline(info, draft.content ?? []) : this.fitContent(info.content.start, draft.content ?? [], depth + 1);
    if (content.length) node.content = content;
    return node;
  }

  /** A filled block: one with its required content (`listItem` gets an empty paragraph). */
  createFilled(name: string, attrs?: Draft['attrs'], content?: KmNode[]): KmElementNode | null {
    const info = this.blocks.get(name);
    if (!info) return null;
    const node = this.fitBlock(info, { type: name, attrs }, 0);
    if (!node || !info.content || info.textblock) return node;
    const children = content ?? [];
    let state: ContentState | null = info.content.start;
    for (const child of children) state = state?.step(child.type) ?? null;
    if (!state) return null;
    const fill = state.fill(this.creatable);
    if (!fill) return null;
    const filled = [...children, ...fill.map(child => this.createFilled(child) as KmElementNode)];
    if (filled.length) node.content = filled;
    else delete node.content;
    return node;
  }

  /** The inline content of a textblock: what it allows, marks it allows in canonical sets, adjacent texts merged. */
  fitInline(info: BlockInfo, drafts: readonly Draft[]): KmNode[] {
    const result: KmNode[] = [];
    let state: ContentState | null = info.content?.start ?? null;
    // The canonical set of the marks of the last draft, kept while the next drafts have the same marks (the same objects, in
    // the same order: readers give every draft of a run of text the marks around it), as the set depends on nothing else.
    // The nodes share its marks, each in an array of its own. `lastSet` is also what the last text node was given.
    let lastMarks: readonly KmMark[] | undefined;
    let lastSet: KmMark[] = [];
    const setOf = (marks: readonly KmMark[]): KmMark[] => {
      if (lastMarks !== undefined && (lastMarks === marks || (lastMarks.length === marks.length && lastMarks.every((mark, index) => mark === marks[index])))) return lastSet;
      lastMarks = marks;
      return (lastSet = this.markSet(marks, info));
    };
    let textSet: KmMark[] | undefined;
    const push = (node: KmNode) => {
      const next = state?.step(node.type) ?? null;
      if (!next) return false;
      state = next;
      result.push(node);
      return true;
    };
    const pushText = (text: string, set: KmMark[]) => {
      if (!text) return;
      const next = state?.step('text') ?? null;
      if (!next) return;
      state = next;
      const previous = result[result.length - 1] as KmTextNode | undefined;
      // Merged into the text before when it has the same marks: the same set, or one that is equal. The text node before
      // was made here, so it can be changed in place.
      if (previous?.type === 'text' && (set === textSet || ((previous.marks?.length ?? 0) === set.length && JSON.stringify(previous.marks ?? []) === JSON.stringify(set)))) {
        previous.text += text;
      } else result.push(set.length ? { type: 'text', text, marks: set.slice() } : { type: 'text', text });
      textSet = set;
    };
    const visit = (draft: Draft, outer: readonly KmMark[]) => {
      const marks = outer.length ? [...outer, ...(draft.marks ?? [])] : (draft.marks ?? NO_MARKS);
      if (this.isText(draft)) {
        pushText(draft.text ?? '', setOf(marks));
        return;
      }
      const atom = this.atoms.get(draft.type);
      if (atom) {
        const attrs = this.atomAttrs(atom, draft.attrs);
        if (attrs) {
          const node: KmElementNode = { type: atom.name };
          if (Object.keys(atom.attrs).length) node.attrs = attrs;
          const set = setOf(marks);
          if (set.length) node.marks = set.slice();
          if (push(node)) return;
        }
        // An atom the block does not allow, or with attributes it does not allow: its text.
        pushText(this.textOf(draft), setOf(marks));
        return;
      }
      // A soft break where the schema has none: a space, as it renders.
      if (draft.type === SOFT_BREAK && !this.blocks.has(SOFT_BREAK)) return pushText(' ', setOf(marks));
      // A block, or an unknown node, inside inline content: its inline content.
      for (const child of draft.content ?? []) visit(child, marks);
    };
    for (const draft of drafts) visit(draft, NO_MARKS);
    return result;
  }

  /**
   * The block content of a parent from drafts: each block placed where the content expression allows it, else wrapped
   * (a paragraph in a list gets a list item), else turned into the default block (a textblock), else unwrapped (a block
   * holding blocks gives its children); inline content outside a textblock goes into the default block. The content is
   * filled at the end when the expression requires more (`listItem+`).
   */
  fitContent(start: ContentState, drafts: readonly Draft[], depth: number): KmElementNode[] {
    const out: KmElementNode[] = [];
    let state = start;
    let inline: Draft[] = [];

    const place = (node: KmElementNode, converted = false): void => {
      const next = state.step(node.type);
      if (next) {
        out.push(node);
        state = next;
        return;
      }
      const wrapping = this.findWrapping(state, node.type);
      if (wrapping) {
        let wrapped: KmElementNode | null = node;
        for (let i = wrapping.length - 1; i >= 0 && wrapped; i--) wrapped = this.createFilled(wrapping[i], undefined, [wrapped]);
        if (wrapped) {
          out.push(wrapped);
          state = state.step(wrapped.type) as ContentState;
          return;
        }
      }
      const info = this.blocks.get(node.type) as BlockInfo;
      if (info.textblock && !converted) {
        // A textblock that does not fit here: the first textblock that does (the default block first), with its content.
        const target = state.next.find(name => this.blocks.get(name)?.textblock && this.creatable(name)) ?? this.defaultBlock;
        if (target !== node.type) {
          const converted = this.fitBlock(this.blocks.get(target) as BlockInfo, { type: target, content: node.content as Draft[] }, depth);
          if (converted) return place(converted, true);
        }
      }
      // A block holding blocks: its children, here.
      if (info.content && !info.textblock) for (const child of node.content ?? []) place(child as KmElementNode);
    };

    const flushInline = () => {
      if (!inline.some(draft => draft.type !== 'text' || (draft.text ?? '').length)) {
        inline = [];
        return;
      }
      const block = this.fitBlock(this.blocks.get(this.defaultBlock) as BlockInfo, { type: this.defaultBlock, content: inline }, depth);
      inline = [];
      if (block) place(block);
    };

    const visit = (draft: Draft): void => {
      if (this.isInline(draft)) {
        inline.push(draft);
        return;
      }
      flushInline();
      const info = this.blocks.get(draft.type);
      const node = info ? this.fitBlock(info, draft, depth) : null;
      if (node) return place(node);
      if ((draft.content ?? []).some(child => !this.isInline(child))) {
        // An unknown node, or one with attributes it does not allow, holding blocks: its children.
        for (const child of draft.content ?? []) visit(child);
        flushInline();
        return;
      }
      // A textblock with attributes it does not allow, an unknown node with inline content or none: the default block.
      const block = this.fitBlock(this.blocks.get(this.defaultBlock) as BlockInfo, { type: this.defaultBlock, content: draft.content }, depth);
      if (block) place(block);
    };

    for (const draft of drafts) visit(draft);
    flushInline();
    const fill = state.fill(this.creatable);
    if (fill) for (const name of fill) out.push(this.createFilled(name) as KmElementNode);
    return out;
  }

  private wrappings = new Map<string, readonly string[] | null>();

  /** The blocks that wrap a node so that it fits a state (`[listItem]` for a paragraph in a list), outermost first. */
  findWrapping(state: ContentState, name: string): readonly string[] | null {
    const cacheKey = `${matcherId(state)}:${state.key}|${name}`;
    if (this.wrappings.has(cacheKey)) return this.wrappings.get(cacheKey) as readonly string[] | null;
    let result: readonly string[] | null = null;
    // Breadth first: one wrapper, then two.
    let frontier: { matcherStart: ContentState; path: string[] }[] = [];
    for (const wrapper of state.next) {
      const info = this.blocks.get(wrapper);
      if (!info?.content || info.textblock || !this.creatable(wrapper)) continue;
      frontier.push({ matcherStart: info.content.start, path: [wrapper] });
    }
    for (let depth = 0; depth < 3 && frontier.length && !result; depth++) {
      const following: typeof frontier = [];
      for (const { matcherStart, path } of frontier) {
        if (matcherStart.step(name)) {
          result = path;
          break;
        }
        for (const wrapper of matcherStart.next) {
          const info = this.blocks.get(wrapper);
          if (!info?.content || info.textblock || !this.creatable(wrapper) || path.includes(wrapper)) continue;
          following.push({ matcherStart: info.content.start, path: [...path, wrapper] });
        }
      }
      frontier = following;
    }
    this.wrappings.set(cacheKey, result);
    return result;
  }
}

const matcherIds = new WeakMap<object, number>();
let nextMatcherId = 0;
const matcherId = (state: ContentState): number => {
  let id = matcherIds.get(state.matcher);
  if (id === undefined) matcherIds.set(state.matcher, (id = nextMatcherId++));
  return id;
};

/** Fills the placeholders of a template with attributes; a missing one is empty, any other brace is literal. */
export const fillText = (template: string, attrs: Draft['attrs'] = {}): string =>
  template.replace(/\{([A-Za-z][\w-]*)\}/g, (_match, name: string) => {
    const value = attrs?.[name];
    return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
