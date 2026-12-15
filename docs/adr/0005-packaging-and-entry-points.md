# 0005. One package, one entry point per text type, custom elements only

- Status: Accepted
- Date: 2026-12-15
- Task: KM-02 (roadmap D4, D5, D6)

## Context

k-meleon is embedded in other applications, from a `<script>` tag to a framework build, on mobile where bytes count. An application that only needs Markdown should not download RTF or the screenplay type. Stencil builds components (a lazy-loaded `dist` with its loader, and standalone custom elements), but has no notion of other entry points.

## Decision

- **Tag prefix `km-`** (D4): `<km-editor>`, `<km-toolbar>`, `<km-block-builder>`. CSS classes and custom properties follow (`km-editor--markdown`, `--km-…`).
- **One package**, `k-meleon` (D5), with these entry points:

  | Import                         | What                                                                  | Built by                    |
  | ------------------------------ | --------------------------------------------------------------------- | --------------------------- |
  | `k-meleon`                     | the core: `registerTextType()`, contracts (types), helpers            | Stencil `dist`              |
  | `k-meleon/loader`              | lazy registration of every component                                  | Stencil `dist`              |
  | `k-meleon/components/<tag>.js` | one standalone custom element, `defineCustomElement()`                | `dist-custom-elements`      |
  | `k-meleon/types/<name>`        | one text type: its object as the default export and as a named export | an extra build step (KM-05) |

- **Text types are built apart from Stencil** (KM-05 picks the tool: a Vite library build or `tsc`), from `src/types/<name>/index.ts` to `dist/text-types/<name>.js` with declarations: `dist/types/` is already Stencil's declaration folder. `package.json` maps `./types/*` to them. A type module imports only `k-meleon` (kept external), so the core is never duplicated.
- **No registration as a side effect of an import**, as for the components (`customElementsExportBehavior: 'default'`): the application calls `registerTextType()`, with the object or with a loader (`() => import('k-meleon/types/markdown')`), and only then does the type's code load.
- **No generated framework wrappers** (D6): React 19, Vue and Angular use custom elements directly; KM-09 documents it with examples. The contracts give the types an application needs (`EditorProperties`, `EditorMethods`, `EditorEventMap`).
- `plain` is part of the core, always registered.

## Consequences

- An application pays for the types it registers, plus the engine, once.
- One version number for everything; a type cannot be released alone. The roadmap reconsiders several packages in V3 (block builder).
- The build gets a second step, which CI checks (KM-05).

## Alternatives

- **All types in the main bundle**: simplest, but every application pays for RTF and screenplay.
- **One package per type** (`@k-meleon/markdown`): independent releases, but versions to keep in step and more release work, for a small team.
- **Types as Stencil components** (`<km-type-markdown>`): would use Stencil's lazy loading, but makes a data object an element, and ties the core to Stencil.
- **Generated wrappers** (Stencil output targets for React, Vue, Angular): more packages to publish for frameworks that already support custom elements.

## Decided questions

Decided by the owner on 2026-12-15, as recommended.

1. **Built-in types without registration.** Should `<km-editor type="markdown">` work with no `registerTextType()` call? Decision: yes in the lazy build (`k-meleon/loader`, the CDN use), where the core pre-registers the built-in types (Markdown, HTML, RTF, later screenplay and code) as lazy loaders, which cost nothing until used; no with the standalone custom elements (`k-meleon/components`), where the application registers what it uses so that its bundler includes only that.
