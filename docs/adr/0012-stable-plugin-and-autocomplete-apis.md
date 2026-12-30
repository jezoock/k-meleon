# 0012. The experimental APIs made stable in 0.6.0

- Status: Accepted (decided by the owner on 2026-12-30, see [Decided questions](#decided-questions)), implemented in 0.6.0 by KM-53 and KM-55
- Date: 2026-12-30
- Task: KM-52 (the audit); KM-53 implements what the owner decided (the core, the components, the syntax and `k-meleon/autocomplete`: KM-54 was merged into it)

## Context

Since 0.5.0 the plugins ([ADR 0006](0006-plugins-and-entities.md)), the linked entities, the autocompletion ([ADR 0011](0011-autocomplete.md)) and three pieces of the declarative syntax (`CommentBlockRule`, `EmbedContent`, `percentEncoded`, [ADR 0004](0004-declarative-syntax.md)) are `@experimental`: they "may change in a minor release". The owner decided that 0.6.0 makes them part of the ordinary API of the package (still 0.x), that breaking changes are allowed before that, each with a migration note, and that after 0.6.0 nothing is removed without a deprecation announced one minor version before (KM-55). The rest of the public API is out of scope, but where these APIs depend on it.

This record is the audit before the freeze. Each API was read as a consumer who will depend on it for years: its names, its shapes, what it will need next, its errors and limits, what is exported, and whether the guides, the ADRs and the `.d.ts` agree. Every break costs the hosts that use 0.5, so a change is proposed only for a concrete reason.

**Checked with probes** (scratch files outside the repository, against the build of `837ef6c`; not committed):

- `tsc --strict` against `dist/types`: a `readonly EditorPlugin[]` cannot be given to `<km-editor>.plugins` nor to `<km-block-builder>.plugins` (TS4104); an `async setup()` is a type error (TS2322); a `Suggestion` whose `data` is a value of an `interface` (no index signature), or holds a `Date`, is a type error.
- Browser tests in Chromium (Vitest, the project's setup): an inline decoration with `attrs: { nodeName: 'mark' }` wraps its range in a `<mark>`; a provider's `connect(context)` that calls `context.setDecorations([])` and `context.setAttributes({})` while the list is open takes the underline of the query and `role="combobox"` away from the autocompletion; an `async` setup runs, and its disposer runs when the plugin stops.
- A unit test of the `comment` rule (the fixture `test/fixtures/text-types/block-builder.ts`): an embedded Markdown document whose text holds `<!-- /km:text -->` is written as it is, and read back as two blocks, the text after the delimiter out of the embedded document.

## Proposed changes

1. **`plugins` of the components takes a read-only list.**
   - Before: `<km-editor>.plugins: EditorPlugin[]`, `<km-block-builder>.plugins: EditorPlugin[]`. After: `readonly EditorPlugin[]` for both.
   - Why: `TextType.plugins` and every list of the rest of the API (`commands`, `inputRules`, `triggers`) are `readonly`, and the editor ignores changes made inside the array (the guide says to assign one); today a `readonly` list, `textType.plugins` included, needs a cast.
   - Not breaking for a host that assigns. Migration: code that pushed into the array it read back assigns a new one (the push did nothing anyway).
   - S, KM-53. **Do.**

2. **`EditorPlugin.setup()` may be `async` in its type.**
   - Before: `setup?(context: PluginContext): Dispose | void`. After: `setup?(context: PluginContext): Dispose | void | PromiseLike<Dispose | void>`.
   - Why: the runtime, ADR 0006 (amendment 8) and the guide accept an `async` setup (a rejection stops the plugin, the disposer it resolves with runs at the stop); the guide has to say "from JavaScript; the TypeScript type wants a disposer or nothing".
   - Not breaking for a plugin. Migration: a host that calls `plugin.setup()` itself (a wrapper of plugins) awaits what it returns.
   - S, KM-53. **Do.**

3. **The attributes of a decoration are DOM attributes only: `nodeName` is left out.**
   - Before: the `attrs` of an `inline` or `block` decoration go to ProseMirror as they are, so `nodeName` wraps the range in an element of that name (a semantic of the engine, not of the contract). After: the same type, but the runtime leaves `nodeName` out and reports it on the console, as `setAttributes()` does for a name out of its list; the doc of `Decoration` says that `class` is added to the classes there and that the others are set as attributes.
   - Why: a stable contract would freeze a behaviour of ProseMirror behind [ADR 0001](0001-engine-encapsulation.md); a wrapping element is what a widget or a class is for.
   - Breaking only for a plugin that used the undocumented key. Migration: a class, or a widget.
   - S, KM-53. **Do.**

4. **`DataProvider.connect()` gets a read-only context.**
   - Before: `connect?(context: PluginContext): DataProvider`, given the autocompletion's own context. After: `connect?(context: ProviderContext): DataProvider`, with `type ProviderContext = Pick<PluginContext, 'host' | 'textType' | 'mode' | 'readOnly' | 'selection' | 'getDocument' | 'textBefore' | 'textBetween' | 'is' | 'canExec' | 'canApply' | 'coordsAt' | 'onUpdate'>` (new, exported with the other types of the autocompletion), and the plugin gives it an object of these members only.
   - Why: a provider holds the plugin's context, so its `setDecorations()`, `setAttributes()`, `mount()`, `onKey()` and `apply()` act in the name of the autocompletion: they replace its decorations and its combobox attributes (probe), add key handlers before its own, and edit. A provider reads the editor (`characterNames()` uses `host`, `textType`, `selection`, `textBefore()`, `textBetween()`, `getDocument()` and `onUpdate()`); it does not write to it. An allow-list (`Pick`) also keeps a member added to `PluginContext` later out of providers until it is chosen for them.
   - Breaking for a provider that used a member left out (none known). Migration: what edits, decorates or shows something is a plugin of its own, next to the autocompletion.
   - S, KM-54 (the type is in `src/core/autocomplete.ts`, with the other types of `k-meleon/autocomplete`). **Do.**

5. **`Suggestion.data` is `unknown`.**
   - Before: `data?: JsonValue`. After: `data?: unknown`.
   - Why: the plugin never reads, copies nor serializes it, it only gives it back to `onChoose` (and `staticSource()` gives the host's own object back); `JsonValue` refuses the host's typed records (an `interface` has no index signature, probe), dates and instances of classes, for no guarantee in return.
   - Breaking for TypeScript only. Migration: an `onChoose` that relied on `JsonValue` narrows (`suggestion.data as User`).
   - S, KM-54. **Do.**

6. **Say which shapes may grow.**
   - Before: nothing says it. After: the docs of the types and the guide of plugins say that `EditorInput` and `EditorUpdate['origin']`, unions the editor gives to a plugin, may gain members in a minor release, so that a plugin treats an unknown one as "something else", with no exhaustive `switch`; and that `PluginContext`, `EditorUpdate` and `SelectionInfo` (implemented by the editor) may gain members, so that a host implements them in its tests only. A new member of a union that a host gives (`Decoration['kind']`, `EditableAttribute`, `AutocompleteInsert`), or a new optional member of an options object, is an addition.
   - Why: V5 will need more inputs (dictation, autocorrection), more decorations and more of the context; without this, each addition breaks an exhaustive `switch` or a mock. It is the part of KM-55's policy that these types need.
   - Not breaking (docs). S, KM-53 (with KM-55). **Do.**

7. **The declarations of `k-meleon/autocomplete` are checked against its code.**
   - Before: `scripts/build-autocomplete.mjs` writes `dist/autocomplete/index.d.ts` by hand, in a template string; `check:package` type-checks a use of it, but nothing checks that `createAutocomplete`, `staticSource`, `jsonSource`, `characterNames` and `AUTOCOMPLETE_LABELS` of `src/autocomplete/` have the declared types (they have today). After: a type test, run by `typecheck`, that assigns each export of `src/autocomplete/index.ts` to its declared type; or the declarations generated from the source, with the core mapped to `k-meleon`.
   - Why: KM-51's report of the API reads the `.d.ts`: a signature changed in the code and not in the template would be a frozen API that the report does not show.
   - Not breaking. S, KM-54. **Do.**

8. **Docs that disagree with the code.**
   - `AutocompleteTrigger.keepTrigger`: the type says "starts with the trigger"; the code and the guide also end a pair with its closing (`[[Projet]]`). Fix the doc of the type.
   - Bounds that throw a `TypeError` but are written nowhere: `debounce` at most 5,000 ms, `cache.size` at most 500, `cache.ttl` from 1 ms to 24 hours. Add them to the doc of the type and to the table of the guide.
   - `docs/guides/plugins.md`: a browser may send a key to the `onKey()` handlers right after a composition (Safari, a note of KM-40): a handler returns `false` for `event.isComposing`, as the autocompletion does. Say it with the other rules of handlers.
   - `docs/guides/custom-text-types.md`: its entity rule writes the pattern of the kind as a literal; use `ENTITY_KIND` of `k-meleon`, exported for that.
   - [ADR 0004](0004-declarative-syntax.md) (decision 6) writes `name: '*'` for a comment rule of every block: the field is `block: '*'`. Recorded here as an erratum, as an accepted record is not edited.
   - At the release: "Experimental in 0.5.0" goes from the guides, `docs/integration.md`, the README and the site, and `@experimental` from the sources and the hand-written declarations, but for what stays experimental (below); `docs/guides/plugins.md` lists `EditableAttributes` among those types but not `EditableAttribute`.
   - Not breaking. S, KM-53 and KM-54, each for its own files. **Do.**

## Kept as they are

- `EditorPlugin`: `name` (unique, the host's first), `commands`, `keymap`, `inputRules` (checked; a plugin with data the editor cannot use is refused whole, with a console error), `setup` (but item 2).
- `PluginContext.onUpdate()`, `onKey()`, `mount()`: they register, return a `Dispose`, and what they added is removed at the stop whatever the disposer does.
- `PluginContext.setDecorations()`, `setAttributes()`: they replace what the plugin set (`[]`, `{}` to clear), with no `Dispose`; consistent with each other.
- `PluginContext.coordsAt()` (clamped; a zero `Rect` once stopped) and `canApply()` (the pair of `apply()`, as `canExec()` is of `exec()`).
- `Decoration`: a union by `kind` that a plugin produces, so that a new kind (a widget `key` that keeps its element across `setDecorations()`, a line decoration) is an addition; `class` and `attrs` (but item 3).
- `EditorUpdate` (`docChanged`, `selectionChanged`, `origin`, `input`) and `EditorInput`: no ranges (ADR 0011, KM-46, rejected them for one internal need); open unions (item 6).
- `EditableAttribute`, `EditableAttributes`: the allow-list of the combobox pattern; a new attribute (`aria-invalid` for a checker) is an addition.
- `Rect`, `Dispose`: plain, and every plugin uses them.
- `TextType.plugins`: `readonly`, frozen by `defineTextType()`, after the host's.
- `SelectionInfo.code` (added by KM-42 to `EditorContext`): what a plugin needs not to open in code.
- The order and the isolation (ADR 0006, amendments 4 to 9): one policy of errors for the whole contract; the editor never throws for a plugin, it reports with the plugin's name and goes on.
- The `entity` atom (`StandardAtoms.entity`: `kind`, `id`, `label`) and `Entity`: three strings, which each type writes with ordinary rules.
- The limits of an entity (`ENTITY_KIND`, `[a-z][a-z0-9-]{0,31}`; `MAX_ENTITY_ID_LENGTH` and `MAX_ENTITY_LABEL_LENGTH`, 256 UTF-16 code units; no control character; a label on one line). They are a format, not an option: from 0.6.0 they cannot move either way. Wider, and an older k-meleon reads what a newer one writes as a link or as text; narrower, and stored values lose their entities. A host with an `_` or a `.` in a kind maps it; nothing seen in V4 asks for more.
- `ENTITY_KIND` (the source of a pattern, for the `patterns` of a rule of a type) and `ENTITY_SCHEME` (`km`, reserved).
- The helpers of `src/core/entity.ts` (`ENTITY`, `entityAttrProblem`, `normalizeEntity`, `isEntity`, `encodeEntityId`, `decodeEntityId`, `entitiesOf`, `MAX_ENTITY_LABEL_SOURCE`) are exported by no entry point: they stay internal. A document from code with an entity that does not fit has its label, and `readEntities()` gives the entities that fit: no host need of a checker of its own seen.
- `readEntities(type, value, { resolveType })`: synchronous, never throws on user input, runs in Node; an options object.
- `getEntities()` of `<km-editor>` and of `<km-block-builder>`: the same name and result (`Promise<Entity[]>`, as the methods of Stencil are); the builder's reads the model.
- `createAutocomplete({ triggers, name })`: an options object, `readonly` triggers, a `TypeError` at creation for what it cannot run, as `staticSource()`, `jsonSource()` and `characterNames()`. The factories of `k-meleon/autocomplete` throw at once, the editor reports at run time, and the data of a provider that does not fit is left out (and told once): three cases, three consistent rules.
- `AutocompleteTrigger`: one shape for four kinds, told by a field and checked at creation; its options, with defaults by kind.
- `AutocompleteMatch`, `AutocompleteInsert` (an entity, text, or a function that gives text or nodes), `onChoose()`.
- `DataProvider.search(query, { signal, limit })`, answered at once or with a promise. Paging, grouping or the trigger asked can come as optional members of `SearchOptions` and `Suggestion`; the one change to avoid is another shape of the answer (an object instead of a list), which would break a host that calls `search()` of a ready-made source to combine it with another.
- `Suggestion` (`id`, `label`, `description`, `image`, `icon`, `disabled`, `highlight`; but item 5): a richer row (a badge, a second line of its own) is an addition.
- `SearchOptions`, `StaticSuggestion`, `StaticSourceOptions`, `JsonSourceOptions` (and the threat model of ADR 0011), `CharacterNamesOptions`, `CreateAutocomplete`: the types of the autocompletion stay in `k-meleon`, so that a provider written against them fits (ADR 0011).
- `staticSource(items, options)`, `jsonSource(options)`, `characterNames(options)` (a trigger, so that it goes in one autocompletion with mentions; its two internal seams are behaviour, not API).
- `AUTOCOMPLETE_LABELS`: the English texts by label key, documented in the guide of localization; a new key is an addition.
- `percentEncoded` of template atom rules: one list of placeholder names, documented in the guide of text types, and what the Markdown form of every entity (`[@Léa](km:user/42)`) depends on.

## Stay experimental after 0.6.0

- **`CommentBlockRule` (the `comment` rule) and `EmbedContent`.** They were the first design of the block builder; [ADR 0007](0007-block-model.md) gave the builder a model and a format of its own, and left the rule "a capability of text types". No built-in type uses it, no guide documents it (ADR 0004 and a test fixture only), and its writer does not escape a delimiter in the text it encloses: an embedded document whose text holds `<!-- /km:text -->` reads back cut in two (probe), where the builder's format escapes it (`<!--\ /km:`). Freezing the rule would freeze that. Keep its `@experimental` marks, and say so in the guide of text types; freeze it when a type needs it, with the escaping of the builder.
- **The look of the list, but k-meleon's classes.** `.km-autocomplete` and `.km-autocomplete-query` are k-meleon's, frozen with the rest. The `--ds-suggestions-*` custom properties that the guide shows are those of `<ds-suggestions>`, which follow the versions of dot-stash, and another list (KM-48, or one of the host) would not have them: the guide says so, rather than k-meleon promising them.

## Rejected

- **Renaming `AutocompleteTrigger.kind` (the kind of the entities) to `entityKind`, `trigger` to `prefix`, or `label` to `listLabel`**: clearer next to the "four kinds of trigger" and `Suggestion.label`, but every host of 0.5 with an entity trigger would change, and the docs and the messages of the `TypeError` already say which is which.
- **`AutocompleteTrigger` as a union of four shapes**: two kinds in one trigger would fail at compile time, but they already throw at creation, and the union adds four names to the API and breaks a trigger built field by field.
- **Exporting the helpers of entities** (`isEntity`, `entityAttrProblem`, `normalizeEntity`): no host need seen, and each would freeze a detail (the messages, the normalization).
- **Renaming `Dispose` to `Disposer`, `Rect` to `ClientRect`**: names of types only; a churn for every plugin, no behaviour gained.
- **The types of the autocompletion in `k-meleon/autocomplete` only**: ADR 0011 keeps them in the core, so that a provider needs no import of the plugin.
- **Wider limits of entities now** (an `_` or a `.` in a kind, longer ids): no need seen, and the limits are a format (above).
- **Removing `CommentBlockRule` and `EmbedContent`**: nothing uses them, but they cost nothing while experimental, and a type of a host may use them (above).
- **The runtime leaving out the keys of a composition for `onKey()` handlers**: one rule for every plugin, but the browsers differ on the key that ends a composition, and a plugin that needs those keys could no longer have them; a documented check (item 8) keeps both.

## The known gaps of V4

The known gaps of the pull requests of V4 (KM-40 to KM-47, #43 to #48) are behaviours, not flaws that a stable contract would freeze: the plugins' keys before the builder's, so that a plugin that takes Enter while it shows nothing stops the split (a documented rule; the autocompletion returns `false` then); the unplaced list of `<ds-suggestions>`; the overlay over the layout viewport, the placement on a phone being the plugin's; the character names of the blocks of the editor's text type only; no request for a query with `/` or `\` in the path of a URL outside HTTP (a rule of security); the list closed at the hand-over of the stand-in editor. The gaps of 0.5.0 that KM-46 closed (relative URLs outside HTTP, names across the builder, stale names) changed no API. One note of KM-40 touches the contract: the keys a browser sends to `onKey()` handlers around a composition, which the guide does not mention (item 8).

## Decided questions

Decided by the owner on 2026-12-30, as recommended.

1. **Which proposed changes.** Decision: all eight, the three that break (items 3, 4 and 5, with no known user) included, each with its migration note in the CHANGELOG.
2. **`CommentBlockRule` and `EmbedContent`.** Decision: they stay experimental after 0.6.0, neither fixed nor removed now; they are frozen when a type needs them, with the escaping of the builder's format.
3. **The rejected changes.** Decision: none is taken back: no rename of the fields of `AutocompleteTrigger`, the limits of entities as they are (a format from 0.6.0), the helpers of entities internal.
4. **The tasks.** Decision: one task, KM-53, implements all the changes, those this record gave to KM-54 included: one pull request and one review, and no two agents on the same types.
