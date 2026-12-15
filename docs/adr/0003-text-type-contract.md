# 0003. The text type contract: data first, code as escape hatches

- Status: Accepted
- Date: 2026-12-15
- Task: KM-02

## Context

The core only handles plain text; Markdown, HTML, RTF, screenplay, code and integrators' own types are plugins. A type must say what content it allows, how it is written, how it is edited and how it looks, without access to the engine (0001). Integrators should be able to write a type without code (requirement 6), and a type may need code for what data cannot say (Fountain parsing, code highlighting, autocompletion).

## Decision

A text type is a `TextType` object (`src/core/text-type.ts`):

| Field                       | What                                                                                                                       | Data or code |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `name`, `label`, `mimeType` | Identity: kebab-case name, display name, MIME type of its source                                                           | data         |
| `schema`                    | Blocks, marks, inline atoms, attributes (`AttrSpec`), nesting (content expressions), rendering                             | data         |
| `syntax`                    | How it is written (0004)                                                                                                   | data         |
| `codec`                     | `parse` and/or `serialize`, for what the syntax cannot describe                                                            | code         |
| `commands`                  | `CommandSpec`: `run` is a list of `EditOperation`s or a function; `isActive`, `isEnabled` are a `StateQuery` or a function | data or code |
| `keymap`                    | `Mod-b` → command id, platform-neutral                                                                                     | data         |
| `inputRules`                | Regular expression before the caret → set a block, wrap, mark, replace text                                                | data         |
| `toolbar`                   | Buttons (command, dot-stash icon name, label key), groups, menus, separators                                               | data         |
| `clipboard`                 | Formats written and read, and their content (source, text, HTML, another type)                                             | data         |
| `behaviors`                 | Enter/Tab flow between blocks, uppercase blocks, indentation                                                               | data         |
| `highlight`                 | Tokens for the text of raw blocks                                                                                          | code         |
| `className`, `labels`       | Styling hook on `<km-editor>`; default English texts of the label keys                                                     | data         |
| `plugins`                   | `EditorPlugin`s active while the type is (0006)                                                                            | code         |

- A type has a `syntax`, a full `codec`, or both (the codec wins where it implements a direction). The type system enforces it.
- **Names**: node and mark names camelCase (content expressions take words only); command ids and type names kebab-case. Types share the standard vocabulary's names (`bold`, `heading`…) and command ids (`bold`, `heading-2`) where they share a meaning, so conversion, the toolbar and shortcuts carry over.
- **Commands as operations**: `toggleMark`, `toggleBlock`, `toggleWrap`, `setBlock`, `insertNode`, `replace`, `splitBlock`, `lift`, `sink`, `setAttrs`, `select`… applied as one transaction. Arguments of `exec(id, args)` override the operations' `attrs` (`exec('link', { href })`). `isActive` and `isEnabled` default to what the operations imply.
- **Core commands**: `undo`, `redo`, `select-all`, `toggle-source` exist in every editor (`CORE_COMMAND_IDS`).
- **Cross-references are validated** at registration (KM-15): every name a type uses exists in its schema or among its commands. The fixtures' checker (`test/helpers/text-types.ts`) is a first version.
- **Composition is plain object spreading**: a custom type starts from another (`{ ...markdown, name: 'my-markdown', syntax: { ...markdown.syntax, atoms: [...] } }`); there is no `extends` field.

## Consequences

- A data-only type is JSON: it can be stored, sent, or edited in a form (the fixtures check it).
- The surface for code is small and explicit (codec, command functions, highlighter, plugins), so it can be reviewed and sandboxed later.
- Behaviours that are not in `behaviors` need a plugin; frequent ones get promoted to data.
- Icon names refer to dot-stash's icon set; the editing icons come with dot-stash 0.4.0 (KM-06), so names used before are provisional.

## Alternatives

- **Types as classes with methods** (as engine extensions usually are): flexible, but not serializable, and integrators must code.
- **A type per engine extension**: couples types to the engine (0001).
- **Inheritance (`extends: 'markdown'`)**: merge rules would have to be specified for every field; spreading is explicit and already works.

## Decided questions

Decided by the owner on 2026-12-15, as recommended.

1. **What `text/plain` holds when copying from a rich Markdown editor.** The source (`**bold**`) or the plain text (`bold`)? Decision: the source for lightweight markup types (Markdown, BBCode, screenplay/Fountain), plain text for HTML and RTF; each type sets it in `clipboard`, as the fixtures do.
