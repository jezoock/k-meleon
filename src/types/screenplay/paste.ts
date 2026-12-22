// A paste into an empty block of a speech (a character cue, a parenthetical, dialogue): what is read from the clipboard is
// Fountain without its context, in which what a character says reads as action. It is put in so that the flow goes on.
// The rules: docs/types/screenplay.md#toolbar-copy-and-paste.

import type { Attrs, KmDocument, KmElementNode, KmNode, KmTextNode } from '../../core';

const SPEECH_BLOCKS = new Set(['character', 'parenthetical', 'dialogue']);
/** What may be under a character cue. Any other element ends the speech. */
const SAID = new Set(['action', 'dialogue', 'parenthetical', 'lyrics', 'note', 'boneyard']);
/** An element of one line that is a mark within another. */
const ASIDE_MARKS: Readonly<Record<string, string>> = { note: 'inlineNote', boneyard: 'inlineBoneyard' };

const block = (type: string, content: KmNode[], attrs?: KmElementNode['attrs']): KmElementNode => ({
  type,
  ...(attrs ? { attrs } : {}),
  ...(content.length ? { content } : {}),
});

const contentOf = (node: KmElementNode) => (node.content ?? []) as KmNode[];
const textOf = (nodes: readonly KmNode[]) => nodes.map(node => (node as KmTextNode).text ?? '').join('');

/** The inline content of a block, split at its line breaks. */
const linesOf = (node: KmElementNode): KmNode[][] => {
  const lines: KmNode[][] = [[]];
  for (const child of contentOf(node)) {
    if (child.type === 'hardBreak') lines.push([]);
    else lines[lines.length - 1].push(child);
  }
  return lines;
};

/** Lines said: one in parentheses is a parenthetical, the others that follow each other are one block of dialogue. */
const said = (lines: readonly KmNode[][]): KmElementNode[] => {
  const blocks: KmElementNode[] = [];
  let run: KmNode[] | null = null;
  const end = () => {
    if (run) blocks.push(block('dialogue', run));
    run = null;
  };
  for (const line of lines) {
    const text = textOf(line).trim();
    if (text.startsWith('(') && text.endsWith(')')) {
      end();
      blocks.push(block('parenthetical', line));
    } else if (run) run.push({ type: 'hardBreak' }, ...line);
    else run = line.slice();
  }
  end();
  return blocks;
};

/** One line of text: it goes into the block as text, whatever element it would read as elsewhere. */
const oneLine = (node: KmElementNode, name: string, attrs: Attrs, line: string): KmElementNode => {
  // A cue into a cue (`@McCLANE`): the element as read, so that it keeps its case.
  if (node.type === 'character' && name === 'character') return node;
  // Action, and the element of the block itself: its text, without the forcing mark.
  if (node.type === 'action' || node.type === name) return block(name, contentOf(node), attrs);
  // Lyrics are something a character says.
  if (node.type === 'lyrics' && name !== 'character') return block('lyrics', contentOf(node), { inSpeech: true });
  const mark = ASIDE_MARKS[node.type];
  if (mark) return block(name, [{ type: 'text', text: textOf(contentOf(node)), marks: [{ type: mark }] }], attrs);
  return block(name, [{ type: 'text', text: line }], attrs);
};

/** A scene heading that needs no mark: what it starts with says what it is. */
const SCENE_HEADING = /^\s*(?:INT|EXT|EST|INT\/EXT|INT\.\/EXT|I\/E)[.\s]/i;

/**
 * The elements that a paste brings in with their case: a cue and a transition (which only a mark lets have lower-case letters,
 * but for the extensions of a cue), and a scene heading that only its mark makes one (`.the ocean`).
 */
export const keepsPastedCase = (node: KmElementNode): boolean =>
  node.type === 'character' || node.type === 'transition' || (node.type === 'sceneHeading' && !SCENE_HEADING.test(textOf(contentOf(node))));

export const pasteIntoSpeech = (document: KmDocument, into: { block: string; attrs: Attrs; text: string }): KmDocument => {
  const { block: name, attrs } = into;
  const nodes = document.content as KmElementNode[];
  if (!SPEECH_BLOCKS.has(name) || !nodes.length) return document;
  const line = into.text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  if (!line.trim()) return document;
  if (!line.includes('\n') && nodes.length === 1) return { type: 'doc', content: [oneLine(nodes[0], name, attrs, line.trim())] };

  // Several lines: up to the first element that ends a speech, they are what the character says.
  let end = 0;
  while (end < nodes.length && SAID.has(nodes[end].type)) end++;
  const run = nodes.slice(0, end);
  const head: KmElementNode[] = [];
  if (name === 'character') {
    // The block waits for a cue: the first line is it, unless what is pasted starts with another element.
    if (run[0]?.type !== 'action') return document;
    const [cue, ...rest] = linesOf(run[0]);
    head.push(block('character', cue, attrs));
    if (rest.length)
      run[0] = block(
        'action',
        rest.flatMap((part, index): KmNode[] => (index ? [{ type: 'hardBreak' }, ...part] : part)),
      );
    else run.shift();
  }
  const speech = run.flatMap(node => {
    // A block without text is a blank line of what was pasted.
    if (node.type === 'action') return node.content ? said(linesOf(node)) : [];
    // Lyrics among what is said stay in the speech.
    return node.type === 'lyrics' ? [{ ...node, attrs: { ...node.attrs, inSpeech: true } }] : [node];
  });
  return { type: 'doc', content: [...head, ...speech, ...nodes.slice(end)] };
};
