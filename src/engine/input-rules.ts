// Input rules: conversions while typing in the rich view (`## ` makes a heading, `**bold**` makes bold). The rules are data
// (`InputRule`, from a text type, its syntax or any other source); this compiles them into ProseMirror's input rules.

import { InputRule as PmInputRule, inputRules, undoInputRule } from 'prosemirror-inputrules';
import type { Attrs, MarkType, NodeType, Schema } from 'prosemirror-model';
import { keymap } from 'prosemirror-keymap';
import { closeHistory } from 'prosemirror-history';
import { Plugin, TextSelection } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import { canJoin, findWrapping } from 'prosemirror-transform';
import type { InputRule, JsonValue, MatchGroup } from '../core';
import { withFormats } from '../core/attrs';
import { capitalize } from './behaviors';

type Handler = (state: EditorState, match: RegExpExecArray, start: number, end: number) => Transaction | null;

const isGroup = (value: JsonValue | MatchGroup): value is MatchGroup => typeof value === 'object' && value !== null && !Array.isArray(value) && 'group' in value;

/** The attributes of a rule for a match: the groups of the match filled in, a token (a fence's language) cut as the schema wants it. */
const attributes = (rule: InputRule, match: RegExpExecArray, type: NodeType | MarkType): Attrs | null => {
  const attrs: Record<string, JsonValue> = {};
  for (const [name, value] of Object.entries(rule.attrs ?? {})) {
    if (!isGroup(value)) {
      attrs[name] = value;
      continue;
    }
    const text = match[value.group] ?? '';
    // A group that matched nothing leaves the attribute at its default (a code fence without an info string: no language).
    if (!text) continue;
    if (value.as === 'length') attrs[name] = text.length;
    else if (value.as === 'number') {
      const number = Number(text);
      if (!Number.isFinite(number)) return null;
      attrs[name] = number;
    } else attrs[name] = text;
  }
  return withFormats(type.spec.kmAttrs as Parameters<typeof withFormats>[0], attrs) as Attrs;
};

/**
 * `setBlock` with `keep`: the matched text stays (what was typed is put in), the block changes type, and is put in capitals if
 * it is one of those, in the same transaction, so that Backspace undoes the whole.
 */
const retype =
  (type: NodeType, rule: InputRule, capitals: ReadonlySet<string>): Handler =>
  (state, match, start, end) => {
    const attrs = attributes(rule, match, type);
    if (!attrs) return null;
    const $start = state.doc.resolve(start);
    const parent = $start.node(-1);
    if (!parent || $start.parent.type === type || !parent.canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) return null;
    const caret = state.selection.empty ? end : Math.max(start, state.selection.from);
    const tr = state.tr.insertText(match[0].slice(caret - start), caret, end);
    tr.setBlockType(start, start, type, attrs);
    if (capitals.has(type.name)) {
      const $block = tr.doc.resolve(start);
      capitalize(tr, capitals, [[$block.start(), $block.end()]]);
    }
    return tr;
  };

const setBlock =
  (type: NodeType, rule: InputRule): Handler =>
  (state, match, start, end) => {
    const attrs = attributes(rule, match, type);
    if (!attrs) return null;
    const $start = state.doc.resolve(start);
    const parent = $start.node(-1);
    if (!parent || !$start.parent.isTextblock || !parent.canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) return null;
    // A leaf (a page break) takes the place of a textblock that holds nothing but the match, and a default block follows it.
    if (type.isLeaf) {
      const after = parent.contentMatchAt($start.indexAfter(-1)).defaultType;
      if (start !== $start.start() || $start.parent.content.size !== end - start || !after?.isTextblock) return null;
      const from = $start.before();
      const tr = state.tr.replaceWith(from, $start.after(), [type.create(attrs), after.create()]);
      return tr.setSelection(TextSelection.create(tr.doc, from + 2));
    }
    const tr = state.tr.delete(start, end);
    return tr.setBlockType(start, start, type, attrs);
  };

const wrap =
  (type: NodeType, rule: InputRule): Handler =>
  (state, match, start, end) => {
    const attrs = attributes(rule, match, type);
    if (!attrs) return null;
    const tr = state.tr.delete(start, end);
    const range = tr.doc.resolve(start).blockRange();
    const wrapping = range && findWrapping(range, type, attrs);
    if (!wrapping) return null;
    tr.wrap(range, wrapping);
    // After a list of the same kind that goes on (a bullet after a bullet list, 3 after 1 and 2): one list.
    const before = tr.doc.resolve(start - 1).nodeBefore;
    if (before && before.type === type && canJoin(tr.doc, start - 1) && continues(before, attrs, rule)) tr.join(start - 1);
    return tr;
  };

/** The block around the textblock gets the attributes of the rule, at the start of its first textblock, when it has none of them. */
const setWrapper =
  (type: NodeType, rule: InputRule): Handler =>
  (state, match, start, end) => {
    const attrs = attributes(rule, match, type);
    const $start = state.doc.resolve(start);
    const depth = $start.depth - 1;
    if (!attrs || depth < 1 || start !== $start.start()) return null;
    const node = $start.node(depth);
    if (node.type !== type || $start.index(depth) !== 0) return null;
    if (Object.keys(attrs).some(name => node.attrs[name] !== type.spec.attrs?.[name]?.default)) return null;
    return state.tr.delete(start, end).setNodeMarkup($start.before(depth), undefined, { ...node.attrs, ...attrs });
  };

/** Whether a list goes on in a new item: the same attributes, but a number (`start`) that follows the items of the list. */
const continues = (before: { attrs: Attrs; childCount: number }, attrs: Attrs, rule: InputRule): boolean =>
  Object.entries(attrs).every(([name, value]) => {
    const source = rule.attrs?.[name];
    if (source && isGroup(source) && source.as === 'number') return typeof before.attrs[name] === 'number' && (before.attrs[name] as number) + before.childCount === value;
    return before.attrs[name] === value;
  });

/** Where a mark rule keeps its text: the group, with the rest of the match (the delimiters) removed. */
const mark =
  (type: MarkType, rule: Extract<InputRule, { mark: string }>): Handler =>
  (state, match, start, end) => {
    const group = rule.group ?? 1;
    const indices = (match as RegExpExecArray & { indices?: ([number, number] | undefined)[] }).indices?.[group];
    if (!indices) return null;
    const length = end - start;
    // The match includes the typed character, which is not in the document yet: what lies past `end` is not there to delete.
    const from = Math.min(indices[0] - match.index, length);
    const to = Math.min(indices[1] - match.index, length);
    if (to <= from) return null;
    const $start = state.doc.resolve(start);
    if (!$start.parent.type.allowsMarkType(type)) return null;
    if (rule.notFollowedBy) {
      const $end = state.doc.resolve(end);
      const next = $end.parent.textBetween($end.parentOffset, Math.min($end.parent.content.size, $end.parentOffset + 1), undefined, '\ufffc');
      if (next && new RegExp(`^(?:${rule.notFollowedBy})`, 'u').test(next)) return null;
    }
    const tr = state.tr;
    if (to < length) tr.delete(start + to, end);
    if (from > 0) tr.delete(start, start + from);
    tr.addMark(start, start + (to - from), type.create(attributes(rule, match, type)));
    tr.removeStoredMark(type);
    return tr;
  };

const text =
  (rule: Extract<InputRule, { text: string }>): Handler =>
  (state, _match, start, end) =>
    state.tr.insertText(rule.text, start, end);

interface Compiled {
  rule: InputRule;
  regexp: RegExp;
  handler: Handler;
}

const compile = (schema: Schema, rule: InputRule, capitals: ReadonlySet<string>): Compiled | null => {
  let handler: Handler | undefined;
  if ('setBlock' in rule && schema.nodes[rule.setBlock]) handler = rule.keep ? retype(schema.nodes[rule.setBlock], rule, capitals) : setBlock(schema.nodes[rule.setBlock], rule);
  else if ('wrap' in rule && schema.nodes[rule.wrap]) handler = wrap(schema.nodes[rule.wrap], rule);
  else if ('setWrapper' in rule && schema.nodes[rule.setWrapper]) handler = setWrapper(schema.nodes[rule.setWrapper], rule);
  else if ('mark' in rule && schema.marks[rule.mark]) handler = mark(schema.marks[rule.mark], rule);
  else if ('text' in rule) handler = text(rule);
  if (!handler) return null;
  // Matches up to the caret; indices of the groups are asked for the mark rules (the text of a group is kept).
  let regexp: RegExp;
  try {
    regexp = new RegExp(`(?:${rule.match})$`, `${rule.ignoreCase ? 'i' : ''}d`);
  } catch {
    // A pattern the browser cannot read (a look-behind in an old one): the rule is left out, the others work.
    return null;
  }
  return { rule, regexp, handler };
};

/** Whether a rule applies where the caret is: its textblocks, and never in raw text (a code block, inline code). */
const applies = (state: EditorState, rule: InputRule, position: number): boolean => {
  const $pos = state.doc.resolve(position);
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return false;
  if (rule.in && !rule.in.includes($pos.parent.type.name)) return false;
  // `atEnd`: nothing follows the caret, or the selection that the typed text replaces.
  if (rule.atEnd && state.selection.$to.parentOffset !== state.selection.$to.parent.content.size) return false;
  const marks = state.storedMarks ?? $pos.marks();
  return !marks.some(candidate => candidate.type.spec.code);
};

/**
 * Whether the Enter key would convert what is before the caret (a rule with `trigger: 'enter'`, a code fence): what a host that
 * takes Enter for itself must leave to the editor.
 */
export const enterRuleMatches = (schema: Schema, rules: readonly InputRule[], state: EditorState): boolean => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 500), $from.parentOffset, undefined, '\ufffc');
  return rules.some(rule => {
    if (rule.trigger !== 'enter') return false;
    const entry = compile(schema, rule, new Set());
    const match = entry?.regexp.exec(before);
    return !!(entry && match && applies(state, entry.rule, $from.pos) && entry.handler(state, match, $from.pos - match[0].length, $from.pos));
  });
};

/** A transaction of a conversion: its own step of the history (what was typed before and after does not join it). */
const conversion = (tr: Transaction): Transaction => closeHistory(tr).setTime(0);

/**
 * The plugins of a list of input rules: the typed rules (when the typed text completes the match), the Enter rules, and
 * Backspace, which undoes the conversion that was just made. A rule whose block or mark the schema does not have, or whose
 * pattern cannot be compiled, is left out.
 */
export const inputRulesPlugins = (schema: Schema, rules: readonly InputRule[], capitals: ReadonlySet<string> = new Set()): Plugin[] => {
  const compiled = rules.map(rule => compile(schema, rule, capitals)).filter((entry): entry is Compiled => !!entry);
  if (!compiled.length) return [];
  const typed = compiled.filter(entry => (entry.rule.trigger ?? 'text') === 'text');
  const onEnter = compiled.filter(entry => entry.rule.trigger === 'enter');
  const plugin = inputRules({
    rules: typed.map(
      ({ rule, regexp, handler }) =>
        new PmInputRule(
          regexp,
          (state, match, start, end) => {
            if (!applies(state, rule, start)) return null;
            const tr = handler(state, match as RegExpExecArray, start, end);
            return tr && conversion(tr);
          },
          { inCode: false, inCodeMark: false },
        ),
    ),
  });
  const enter = keymap({
    Enter: (state, dispatch) => {
      const { $from, empty } = state.selection;
      if (!empty || !$from.parent.isTextblock) return false;
      const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 500), $from.parentOffset, undefined, '\ufffc');
      for (const entry of onEnter) {
        const match = entry.regexp.exec(before);
        if (!match || !applies(state, entry.rule, $from.pos)) continue;
        const start = $from.pos - match[0].length;
        const tr = entry.handler(state, match, start, $from.pos);
        if (!tr) continue;
        if (dispatch) dispatch(conversion(tr).setMeta(plugin, { transform: tr, from: start, to: $from.pos, text: match[0] }));
        return true;
      }
      return false;
    },
    Backspace: undoInputRule,
  });
  return [plugin, enter];
};
