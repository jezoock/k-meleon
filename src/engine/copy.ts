// What copy and cut put in the clipboard as HTML: the content as the rich view renders it, through the same safety as the
// view (docs/adr/0003-text-type-contract.md): only elements of the allow-list, no `on*` attributes, no URL that is not safe,
// no style, no class or attribute of the engine. What stays is what another application, or another k-meleon editor, needs:
// the elements, links and images, `start` of lists, the language of a code block (`language-js`) and the rest of its info
// string (`data-km-info`, inert), an entity (`data-km-entity`),
// and, on the first element, the `data-pm-slice` that tells a k-meleon editor how far the slice is open (its paste uses it).

import { DOMSerializer } from 'prosemirror-model';
import type { Schema } from 'prosemirror-model';
import { DANGEROUS_TAGS, SAFE_TAGS } from '../core/render';
import { isSafeUrl } from '../core/url';
import { TASK_ITEM } from './schema';

/** The attributes any element may keep. */
const GLOBAL_ATTRIBUTES: ReadonlySet<string> = new Set(['title', 'lang', 'dir']);

/** The attributes an element keeps besides the global ones, by element. A URL goes through `isSafeUrl()`. */
const ELEMENT_ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  a: new Set(['href']),
  img: new Set(['src', 'alt', 'width', 'height']),
  ol: new Set(['start', 'reversed', 'data-km-loose']),
  ul: new Set(['data-km-loose']),
  li: new Set(['value']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  pre: new Set(['data-km-info']),
  span: new Set(['data-km-entity', 'data-id', 'data-km-soft-break']),
};

const URL_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'src']);

/** A class a code block carries for its language: the only class that is kept. */
const LANGUAGE_CLASS = /^language-[\w+#.-]+$/;

/** Whether an attribute of an element is kept. */
const keeps = (tag: string, name: string, value: string): boolean => {
  if (name.startsWith('on')) return false;
  if (name === 'class') return tag === 'code' && LANGUAGE_CLASS.test(value);
  if (!GLOBAL_ATTRIBUTES.has(name) && !ELEMENT_ATTRIBUTES[tag]?.has(name)) return false;
  return !URL_ATTRIBUTES.has(name) || isSafeUrl(value);
};

/**
 * The checkbox of a task list item, the first element of its `<li>`: kept as GFM renders it (disabled, checked or not), the
 * one form of `<input>` that is. `false` for any other element.
 */
const keepTaskCheckbox = (element: Element): boolean => {
  const item = element.parentNode as Element | null;
  if (element.localName !== 'input' || element.getAttribute('type') !== 'checkbox' || item?.localName !== 'li' || item.firstElementChild !== element) return false;
  for (const { name } of Array.from(element.attributes)) if (name !== 'type' && name !== 'checked') element.removeAttribute(name);
  element.setAttribute('disabled', '');
  return true;
};

/** Cleans the element that holds the content of a task list item: its content takes its place. */
const unwrapTaskContent = (element: Element): boolean => element.localName === 'div' && element.getAttribute('class') === TASK_ITEM.content;

/**
 * Cleans a tree of elements in place: an element that is not in the allow-list is replaced by its content (one that runs code
 * or loads documents, with it), and the attributes that are not allowed are removed.
 */
export const cleanClipboardTree = (root: ParentNode): void => {
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType !== 1) {
      // Text stays; comments and anything else go.
      if (child.nodeType !== 3) root.removeChild(child);
      continue;
    }
    const element = child as Element;
    const tag = element.localName.toLowerCase();
    if (keepTaskCheckbox(element)) continue;
    if (DANGEROUS_TAGS.has(tag)) {
      root.removeChild(element);
      continue;
    }
    // A soft break is a space for other applications (CommonMark); the attribute says to a k-meleon editor that it is one.
    if (element.hasAttribute('data-km-soft-break')) element.textContent = ' ';
    cleanClipboardTree(element);
    if (!SAFE_TAGS.has(tag) || unwrapTaskContent(element)) {
      while (element.firstChild) root.insertBefore(element.firstChild, element);
      root.removeChild(element);
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      if (!keeps(tag, attribute.name.toLowerCase(), attribute.value)) element.removeAttribute(attribute.name);
    }
    // Never a style, whatever the list of attributes a DOM implementation gives.
    element.removeAttribute('style');
  }
};

type Fragment = Parameters<DOMSerializer['serializeFragment']>[0];
type Target = Parameters<DOMSerializer['serializeFragment']>[2];

/**
 * The serializer of the HTML a copy writes: the one of the schema (each node and mark renders as its type says, which is already
 * safe), its output cleaned by `cleanClipboardTree()` in case a rendering was not.
 */
export const clipboardSerializer = (schema: Schema): DOMSerializer => {
  const base = DOMSerializer.fromSchema(schema);
  return new (class extends DOMSerializer {
    // The nested calls (`target`) are part of the same tree: it is cleaned once, at the top.
    serializeFragment(fragment: Fragment, options: { document?: Document } = {}, target?: Target) {
      const result = super.serializeFragment(fragment, options, target);
      if (!target) cleanClipboardTree(result);
      return result;
    }
  })(base.nodes, base.marks);
};
