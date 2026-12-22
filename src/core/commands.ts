// Commands, key bindings and input rules. A command is data (a list of edit operations) or a function on an
// `EditorContext`; either way it never sees the engine (docs/adr/0003-text-type-contract.md).

import type { Attrs, JsonValue, KmNode, Position } from './document';
import type { EditorContext } from './context';
import type { LabelKey } from './schema';

/** The id of a command: kebab-case (`bold`, `heading-2`, `bullet-list`). Text types sharing a meaning share the id. */
export type CommandId = string;

/** The commands of every editor, whatever its text type. */
export const CORE_COMMAND_IDS = ['undo', 'redo', 'select-all', 'toggle-source'] as const;

/** The id of a command of every editor. */
export type CoreCommandId = (typeof CORE_COMMAND_IDS)[number];

/** The arguments of a command (`{ href: 'https://…' }` for `link`). In declarative operations, they override `attrs`. */
export type CommandArgs = Readonly<Record<string, JsonValue>>;

/**
 * An edit, as data. A list of operations is applied as one transaction: one undo step, all or nothing. Operations act on
 * the selection unless they say otherwise; `attrs` are merged with the arguments the command is run with.
 */
export type EditOperation =
  /** Replaces the selection with text (marks as typed text gets them). */
  | { op: 'insertText'; text: string }
  /** Inserts a node at the selection (a `horizontalRule`, an `image`). */
  | { op: 'insertNode'; node: KmNode }
  /** Replaces a range (the selection by default) with text or nodes: an autocompletion inserting an entity. */
  | { op: 'replace'; from?: Position; to?: Position; content: string | readonly KmNode[] }
  /** Adds the mark to the selection, or removes it where the whole selection has it. */
  | { op: 'toggleMark'; mark: string; attrs?: Attrs }
  /**
   * Adds the mark to the selection (replacing the mark of this type that is there, so that a link can be edited), or to what is
   * typed next at a caret. With `extend`, a caret inside a run of text that has the mark acts on the whole run (the link under the
   * caret), and a caret anywhere else does nothing (`false`), unless there is `insert`: there it inserts a text that has the
   * mark, the argument named `insert.text`, else the argument named `insert.fallback` (a link without a selection: its text,
   * else its URL).
   */
  | { op: 'addMark'; mark: string; attrs?: Attrs; extend?: boolean; insert?: { text: string; fallback: string } }
  /** Removes the mark from the selection, or from what is typed next at a caret; `extend` as for `addMark`. */
  | { op: 'removeMark'; mark: string; extend?: boolean }
  /** Makes the selected textblocks of this type (a heading). */
  | { op: 'setBlock'; block: string; attrs?: Attrs }
  /** `setBlock`, or back to the default block where they already are of this type and attributes. */
  | { op: 'toggleBlock'; block: string; attrs?: Attrs }
  /** Wraps the selected blocks in a block (a list, a blockquote), or lifts them out of it where they already are. */
  | { op: 'toggleWrap'; block: string; attrs?: Attrs }
  /** Lifts the selected blocks out of their parent (Shift-Tab in a list). */
  | { op: 'lift' }
  /** Nests the selected list items into the previous one (Tab in a list). */
  | { op: 'sink' }
  /** Splits the textblock at the selection; the new block gets `block`, if given (Enter). */
  | { op: 'splitBlock'; block?: string; attrs?: Attrs }
  /**
   * Switches an attribute of the innermost `block` around each selected textblock (the list items of the selection): where
   * every one has a value other than `off`, they all get `off`; else those that have `off` get `on`. A block whose attribute
   * is `null` is left alone, unless `off` is `null`. `false` where there is no block to switch. A checkbox:
   * `{ op: 'toggleAttr', block: 'listItem', attr: 'checked', on: true, off: false }`; a task or a plain item: `on: false, off: null`.
   * With `wrap`, where no selected textblock has a `block` around it, the selection is first wrapped in that block (as
   * `toggleWrap` does: a list), and the new blocks get `on`.
   */
  | { op: 'toggleAttr'; block: string; attr: string; on: JsonValue; off: JsonValue; wrap?: string }
  /** Sets attributes of the block at `at` (the selected textblock by default). */
  | { op: 'setAttrs'; attrs: Attrs; at?: Position }
  /** Moves the selection; `head` defaults to `anchor`. */
  | { op: 'select'; anchor: Position; head?: Position };

/** A test of the editor state, as data: a mark at the selection, the selected textblock's type, an ancestor block. */
export type StateQuery = { mark: string; attrs?: Attrs } | { block: string; attrs?: Attrs } | { within: string; attrs?: Attrs };

/** The kinds of field a command can ask the user for: a URL (checked with `isSafeUrl()`), or a text. */
export type PromptFieldKind = 'url' | 'text';

/** An argument a command asks the user for (`href` of `link`). */
export interface PromptField {
  /** The name of the argument: the key of `CommandArgs` the value is given under. */
  name: string;
  /** The label key of the field (`url`, `title`), resolved as the other labels. */
  label: LabelKey;
  kind: PromptFieldKind;
  /** The command cannot run without a value. Default `false`: an empty value leaves the argument out. */
  required?: boolean;
  /** Asked only where the command inserts text: at a caret, with nothing selected, outside this mark (the text of a new link). */
  atCaretOutside?: string;
  /**
   * Where the current value comes from: the attribute `attr` (default `name`) of the mark, when the selection is in it, or
   * of the selected textblock, when it is of this block type.
   */
  from?: { mark: string; attr?: string } | { block: string; attr?: string };
}

/**
 * What a command asks the user for, when the editor runs it from its interface (a button, a key binding, `runCommand()`)
 * without the arguments: a prompt, which the host can answer instead (`kmPrompt`). `exec()` never prompts: without the
 * required arguments it returns `false`, as before.
 */
export interface CommandPrompt {
  fields: readonly PromptField[];
  /**
   * A command that undoes what the prompt edits, offered as a button of the prompt where a field was read from the document
   * (the selection is in the mark): `{ command: 'unlink', label: 'removeLink' }`.
   */
  remove?: { command: CommandId; label: LabelKey };
}

/** A command as a function: it applies its edit (through the context) and says whether it could. */
export type CommandFn = (context: EditorContext, args?: CommandArgs) => boolean;

/** A command of a text type or of a plugin. */
export interface CommandSpec {
  id: CommandId;
  label?: LabelKey;
  /** What it does: operations (data), or a function. */
  run: readonly EditOperation[] | CommandFn;
  /**
   * Whether it is on at the selection (a pressed toolbar button). Default: for a single `toggleMark`, `toggleBlock` or
   * `toggleWrap` operation, whether that mark or block is there; else never.
   */
  isActive?: StateQuery | ((context: EditorContext) => boolean);
  /** Whether it can run. Default: whether its operations apply to the current state (a dry run). */
  isEnabled?: StateQuery | ((context: EditorContext) => boolean);
  /**
   * The arguments the user is asked for. Without them, `canExec()` and the toolbar tell whether the command could run with
   * a value for each (a dry run with sample values), and running it from the interface opens a prompt.
   */
  prompt?: CommandPrompt;
  /**
   * `true`: the command changes nothing in the content (it prints, or exports it). Its button stays available in a read-only
   * editor and in the source view; a disabled editor disables it. A command that says so and edits the document does not run.
   */
  keepsContent?: boolean;
}

/**
 * A key or key combination, in a platform-neutral notation: modifiers `Mod` (Cmd on Apple platforms, Ctrl elsewhere),
 * `Ctrl`, `Alt`, `Shift`, `Meta`, then a key name as `KeyboardEvent.key` gives it, joined with `-`: `Mod-b`,
 * `Shift-Enter`, `Mod-Alt-1`, `Tab`.
 */
export type KeyChord = string;

/** What a key runs: a command, or a command with arguments. */
export type KeyBinding = CommandId | { command: CommandId; args?: CommandArgs };

/** Key bindings, by chord. */
export type KeyBindings = Readonly<Record<KeyChord, KeyBinding>>;

/**
 * A group of the match of an input rule, as an attribute value: its text, as a number, or its length (`###` → 3). A group
 * that matched nothing leaves the attribute at its default.
 */
export interface MatchGroup {
  group: number;
  as?: 'string' | 'number' | 'length';
}

/**
 * A conversion while typing, in the rich view. `match` is a regular expression source tested, after each typed character,
 * against the text of the textblock before the caret; it must match up to the caret (an implicit `$`). The matched text is
 * replaced by the result. Backspace right after undoes it.
 */
export type InputRule = {
  match: string;
  /** Matches letters regardless of case (`int. ` as `INT. `). Default `false`. */
  ignoreCase?: boolean;
  /** The textblocks it applies in. Default: all. */
  in?: readonly string[];
  /** Attributes of the result; values may be groups of the match. */
  attrs?: Readonly<Record<string, JsonValue | MatchGroup>>;
  /**
   * What triggers it: `'text'` (default), a typed character that completes the match, or `'enter'`, the Enter key pressed with
   * the caret after text that matches (a code fence: ```` ```js ````, Enter). The conversion then takes the place of the line
   * break. Backspace right after undoes either.
   */
  trigger?: 'text' | 'enter';
  /**
   * The rule applies only where nothing follows the caret in the textblock (`(` in an empty dialogue). Default `false`.
   */
  atEnd?: boolean;
} & (
  | {
      /** The textblock becomes this block (`# ` → heading). */
      setBlock: string;
      /** The matched text stays in the block: only its type changes (`INT. ` starts a scene heading). Default `false`. */
      keep?: boolean;
    }
  | { /** The textblock is wrapped in this block (`- ` → bullet list). */ wrap: string }
  | {
      /**
       * The block around the textblock gets `attrs`, and the matched text goes (`[ ] ` at the start of a list item makes it a
       * task). Only for the first textblock of a block of this name whose attributes are still at their defaults.
       */
      setWrapper: string;
    }
  | {
      /** The text of `group` (default 1) is kept, with this mark (`**bold**`). */
      mark: string;
      group?: number;
      /**
       * A regular expression source for the character that, right after the caret, stops the rule: the closing `_` of `_a_b` is
       * inside a word, so it closes nothing (`_` does not make emphasis inside words, as in the reading of Markdown).
       */
      notFollowedBy?: string;
    }
  | { /** The match is replaced by this text (`--` → `—`). */ text: string }
);
