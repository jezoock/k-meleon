// The two sides of the differential test of the Markdown type: the structure k-meleon reads from a source, and the one
// commonmark.js (the reference implementation of CommonMark) reads, both normalized to the same plain shape so that they can
// be compared: a block tree, with inline content as runs of text and the marks they carry.

import { Parser } from 'commonmark';
import type { Node as CmNode } from 'commonmark';
import type { KmDocument, KmElementNode, KmNode, KmTextNode } from '../../src/core';

/** A run of inline content: text with its marks, a hard or a soft break, or an image. */
export type Run = { text: string; marks: string[] } | { br: true } | { soft: true } | { img: { src: string; alt: string; title: string } };

/** A block: its kind, what describes it, and its children (blocks or runs). */
export type Block =
  | { block: 'paragraph'; runs: Run[] }
  | { block: 'heading'; level: number; runs: Run[] }
  | { block: 'blockquote'; children: Block[] }
  | { block: 'bulletList'; loose?: true; tasks?: (boolean | null)[]; items: Block[][] }
  | { block: 'orderedList'; loose?: true; tasks?: (boolean | null)[]; start: number; items: Block[][] }
  /** `language` is the whole info string. */
  | { block: 'code'; language: string; text: string }
  | { block: 'rule' };

/** A URL as a person reads it: percent-escapes decoded (commonmark.js encodes destinations, k-meleon keeps them as written). */
const readable = (url: string): string => {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
};

/** The marks of a run, as k-meleon keeps them: a mark inside itself is one mark, and inline code excludes every other mark. */
const normalizeMarks = (marks: string[]): string[] => {
  const unique = [...new Set(marks)].sort();
  return unique.includes('code') ? ['code'] : unique;
};

const mergeRuns = (runs: Run[]): Run[] => {
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if ('text' in run) {
      if (!run.text) continue;
      if (last && 'text' in last && last.marks.join() === normalizeMarks(run.marks).join()) {
        last.text += run.text;
        continue;
      }
      merged.push({ text: run.text, marks: normalizeMarks(run.marks) });
    } else merged.push(run);
  }
  return merged;
};

// k-meleon

const markName = (mark: { type: string; attrs?: Record<string, unknown> }) =>
  mark.type === 'link' ? `link(${readable(String(mark.attrs?.href))}${mark.attrs?.title ? ` "${String(mark.attrs.title)}"` : ''})` : mark.type;

const kmRuns = (nodes: readonly KmNode[] | undefined): Run[] =>
  mergeRuns(
    (nodes ?? []).map((node): Run => {
      if (node.type === 'text') {
        const text = node as KmTextNode;
        return { text: text.text, marks: (text.marks ?? []).map(markName).sort() };
      }
      const element = node as KmElementNode;
      if (element.type === 'hardBreak') return { br: true };
      if (element.type === 'softBreak') return { soft: true };
      if (element.type === 'image') {
        const attrs = element.attrs ?? {};
        return { img: { src: readable(String(attrs.src)), alt: String(attrs.alt ?? ''), title: String(attrs.title ?? '') } };
      }
      return { text: '', marks: [] };
    }),
  );

/** The checkboxes of the items of a list (GFM's task lists, which commonmark.js does not read): `null` for a plain item. */
const tasksOf = (items: KmElementNode[]) => {
  const tasks = items.map(item => (item.attrs?.checked ?? null) as boolean | null);
  return tasks.some(task => task !== null) ? { tasks } : {};
};

/** The info string of a code block, put together as commonmark.js has it: the language, a space, the rest (`info`). */
const infoString = (language: unknown, info: unknown): string => {
  if (typeof info !== 'string') return String(language ?? '');
  // An `info` that starts with the token of the language is the whole info string (`{.haskell}`).
  return typeof language === 'string' && /[\w+#.-]+/.exec(info)?.[0] !== language ? `${language} ${info}` : info;
};

const kmBlock = (node: KmElementNode): Block => {
  const attrs = node.attrs ?? {};
  const children = (node.content ?? []) as KmElementNode[];
  switch (node.type) {
    case 'heading':
      return { block: 'heading', level: Number(attrs.level), runs: kmRuns(node.content) };
    case 'blockquote':
      return { block: 'blockquote', children: children.map(kmBlock) };
    case 'bulletList':
      return {
        block: 'bulletList',
        ...(attrs.tight === false ? { loose: true as const } : {}),
        ...tasksOf(children),
        items: children.map(item => ((item.content ?? []) as KmElementNode[]).map(kmBlock)),
      };
    case 'orderedList':
      return {
        block: 'orderedList',
        ...(attrs.tight === false ? { loose: true as const } : {}),
        ...tasksOf(children),
        start: Number(attrs.start ?? 1),
        items: children.map(item => ((item.content ?? []) as KmElementNode[]).map(kmBlock)),
      };
    case 'codeBlock':
      return { block: 'code', language: infoString(attrs.language, attrs.info), text: (node.content ?? []).map(child => (child as KmTextNode).text).join('') };
    case 'horizontalRule':
      return { block: 'rule' };
    default:
      return { block: 'paragraph', runs: kmRuns(node.content) };
  }
};

/** The runs of a text whose line ends are soft breaks (raw HTML, which k-meleon keeps as text). */
const textRuns = (text: string, marks: string[]): Run[] => text.split('\n').flatMap((line, index): Run[] => [...(index ? [{ soft: true } as const] : []), { text: line, marks }]);

/** The structure of a document of the Markdown type. */
export const fromDocument = (document: KmDocument): Block[] => (document.content as KmElementNode[]).map(kmBlock);

// commonmark.js

const plainText = (node: CmNode): string => {
  let text = '';
  for (let child = node.firstChild; child; child = child.next) {
    if (child.type === 'text' || child.type === 'code' || child.type === 'html_inline') text += child.literal ?? '';
    else if (child.type === 'softbreak' || child.type === 'linebreak') text += ' ';
    else text += plainText(child);
  }
  return text;
};

const cmRuns = (node: CmNode, marks: string[] = []): Run[] => {
  const runs: Run[] = [];
  for (let child = node.firstChild; child; child = child.next) {
    switch (child.type) {
      case 'text':
        runs.push({ text: child.literal ?? '', marks: [...marks].sort() });
        break;
      case 'html_inline':
        // Kept as text by k-meleon, whose line ends are soft breaks.
        runs.push(...textRuns(child.literal ?? '', [...marks].sort()));
        break;
      case 'softbreak':
        runs.push({ soft: true });
        break;
      case 'linebreak':
        runs.push({ br: true });
        break;
      case 'code':
        runs.push({ text: child.literal ?? '', marks: [...marks, 'code'].sort() });
        break;
      case 'emph':
        runs.push(...cmRuns(child, [...marks, 'italic']));
        break;
      case 'strong':
        runs.push(...cmRuns(child, [...marks, 'bold']));
        break;
      case 'link':
        runs.push(...cmRuns(child, [...marks, `link(${readable(child.destination ?? '')}${child.title ? ` "${child.title}"` : ''})`]));
        break;
      case 'image':
        runs.push({ img: { src: readable(child.destination ?? ''), alt: plainText(child), title: child.title ?? '' } });
        break;
      default:
        break;
    }
  }
  return mergeRuns(runs);
};

/** A quote or an item with nothing in it is one empty paragraph in k-meleon: its schema requires a block. */
const nonEmpty = (blocks: Block[]): Block[] => (blocks.length ? blocks : [{ block: 'paragraph', runs: [] }]);

const cmBlocks = (parent: CmNode): Block[] => {
  const blocks: Block[] = [];
  for (let node = parent.firstChild; node; node = node.next) {
    switch (node.type) {
      case 'paragraph':
        blocks.push({ block: 'paragraph', runs: cmRuns(node) });
        break;
      case 'heading':
        blocks.push({ block: 'heading', level: node.level, runs: cmRuns(node) });
        break;
      case 'block_quote':
        blocks.push({ block: 'blockquote', children: nonEmpty(cmBlocks(node)) });
        break;
      case 'list': {
        const items: Block[][] = [];
        for (let item = node.firstChild; item; item = item.next) items.push(nonEmpty(cmBlocks(item)));
        const loose = node.listTight ? {} : { loose: true as const };
        const data =
          node.listType === 'ordered' ? { block: 'orderedList' as const, ...loose, start: node.listStart ?? 1, items } : { block: 'bulletList' as const, ...loose, items };
        blocks.push(data);
        break;
      }
      case 'code_block':
        blocks.push({ block: 'code', language: node.info ?? '', text: (node.literal ?? '').replace(/\n$/, '') });
        break;
      case 'thematic_break':
        blocks.push({ block: 'rule' });
        break;
      case 'html_block':
        // What k-meleon keeps as text: the literal source, as a paragraph of text.
        blocks.push({ block: 'paragraph', runs: mergeRuns(textRuns((node.literal ?? '').replace(/\n$/, ''), [])) });
        break;
      default:
        break;
    }
  }
  return blocks;
};

/** The structure commonmark.js reads from a source. */
export const fromCommonMark = (source: string): Block[] => cmBlocks(new Parser().parse(source));
