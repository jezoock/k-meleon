# 0001. ProseMirror is the engine, behind k-meleon's own contracts

- Status: Accepted
- Date: 2026-12-15
- Task: KM-02 (roadmap D1)

## Context

A rich text editor that works on mobile needs years of work on contenteditable: IME composition (Android keyboards, CJK input), selection mapping, paste normalisation, undo history, collaborative-safe transactions. ProseMirror (MIT) solves these and is the base of many editors (Tiptap, Remirror). But k-meleon promises its integrators a stable API across V1 to V4, and text types written by third parties: if they were written against ProseMirror's API, every ProseMirror change, and any later change of engine, would break them.

## Decision

- ProseMirror is the editing engine, installed by KM-03 and imported **only** in `src/engine/`, the adapter layer.
- No ProseMirror type appears in the public API: not in `src/core/`, not in the properties, methods or events of the components, not in the contract of text types or plugins. ESLint enforces it (`no-restricted-imports` for `src/core/`, `src/types/` and `src/components/`).
- Text types are compiled by the adapter: their `TextTypeSchema` to a ProseMirror `Schema`, their syntax or codec to a parser and serializer of `KmDocument`, their key bindings and input rules to ProseMirror plugins, their `RenderSpec`s to `toDOM`/`parseDOM`.
- Commands and plugins act through `EditorContext` and `PluginContext`: edit operations as data (`EditOperation`), positions as numbers, decorations as data.
- The document JSON (`KmDocument`) is shaped like ProseMirror's JSON so the adapter converts it with `Node.fromJSON`/`toJSON`, without a mapping table.

## Consequences

- Text types and plugins are testable in Node, without a DOM engine.
- Some ProseMirror power is out of reach of third-party code (custom node views, arbitrary transactions). When a need appears, it is added to the contexts as a k-meleon concept, not passed through.
- Two leaks are accepted, as conventions rather than types: content expressions use ProseMirror's grammar (`'listItem+'`), and positions count as ProseMirror counts (documented in `Position`: only offsets inside one textblock may be computed).
- The adapter is a real layer to maintain (KM-03, then each feature that needs a new operation).

## Alternatives

- **Expose ProseMirror** (as Tiptap does): more power, less code, but couples every type and plugin to one engine and its versions.
- **Lexical, Slate, Quill**: Lexical has a framework-free core, but its nodes are classes (code), which fits less a contract where text types are data; Slate is React-only; Quill's model (Delta) is flat and weak for nested blocks (lists, block builder).
- **contenteditable without an engine**: the mobile and IME work would be the project.
