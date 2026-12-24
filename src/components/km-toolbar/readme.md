# km-toolbar

## Usage

```html
<!-- The editor renders it before its editable area… -->
<km-editor toolbar type="markdown"></km-editor>

<!-- …or put it anywhere in the same document (or shadow root), by the id of the editor. It can come before the editor. -->
<km-toolbar for="body"></km-toolbar>
<km-editor id="body" type="markdown"></km-editor>

<script type="module">
  // Or give it the element.
  document.querySelector('km-toolbar').editor = document.querySelector('km-editor');
</script>
```

The buttons come from the `toolbar` of the active text type (`ToolbarItem[]`: buttons, groups, separators), its commands and its key bindings. The toolbar asks the editor for them (`getToolbar()`, `getCommandStates()`: no ProseMirror, no access to the text type) and follows it:

- **Text type**: `kmTypeChange` builds the buttons again (a type that loads late, a type without a toolbar: the toolbar is hidden while it has no buttons).
- **Selection and content**: `kmSelectionChange`, `kmInput` and the focus events refresh the state of all the buttons with one call. A toggle command (`isActive`, or a single `toggleMark`, `toggleBlock` or `toggleWrap` operation) is a pressed button where it is on; a command that cannot run (`canExec()`, its `isEnabled`) is unavailable. A change from code that emits nothing (`setValue()` without `emit`, `value` set as a property, `setDocument()`, a form reset) refreshes it as well: the editor tells its toolbars with an internal signal (`kmToolbarRefresh`, not part of the API), so that the public `kmInput` and `kmChange` stay what they are. A change of `type` rebuilds the buttons (`kmTypeChange`) and reads their state again.
- **States**: all the buttons are unavailable while the editor is `readonly` or `disabled` (also by a disabled `<fieldset>`), and, in the source view (`mode="source"`), all but `toggle-source`, which is pressed (`aria-pressed="true"`) there and stays unavailable when the toolbar is locked (`readonly`, `disabled`) or when the type has no source view (`plain`). A command that keeps the content (`CommandSpec.keepsContent`: print) is available in a read-only editor and in the source view, and unavailable only in a disabled editor. A command the engine does not support yet (commands as functions, the toggle operations of marks and blocks, until their tasks) is unavailable, and a command that fails when it runs is logged (`console.warn`), not thrown.
- **The editor**: the toolbar connects to the element `editor`, else to the element `for` names. With `for`, the document is watched, so the editor can be added after the toolbar, or replaced by another element with the same id; the toolbar lets go of one that is removed.
- **Commands**: a click runs the command (`runCommand()` of the editor: `exec()`, except that a command that asks for arguments, as the link of Markdown, opens its prompt, see the [readme of km-editor](../km-editor/readme.md#prompts)) and leaves the focus and the selection in the editor (a `mousedown` that does not take the focus). From the keyboard, the focus stays on the button. An item whose command no one defined (a type that is not valid, see KM-15) is left out, with a `console.warn` once.
- **Groups and menus**: a group (`display: 'group'`, the default) shows its buttons side by side, as a `role="group"` named by its label. A `display: 'menu'` group is a menu button: it shows the active item (its label, and its icon), else the icon of the group, or its label when it has none, and opens a menu of the items of the group.

- **Focus**: the toolbar and its menu are part of the editor's focus session (`kmFocus`, `kmBlur` and `kmChange` of the editor count them as one): moving the focus between the editor and the toolbar emits none of them, and leaving all of them ends the session. A rebuild that removes the button that has the focus moves it to the tab stop, which is kept on the same command when it still exists (items are keyed by command, not by position).

## Labels

The label of a button is a label key, resolved in this order: the `labels` of the toolbar, the `labels` of the editor (`<km-editor labels='{"bold": "Gras"}'>`), the `labels` of the text type, then the English texts of the standard vocabulary (`bold`, `heading2`, `undo`, `toggleSource`…: `labels.ts`). The keys tried for a button are its own `label`, the `label` of its command, the id of the command and its camel case (`heading-1` → `heading1`); a button no key names gets a text made from the id (`Heading 1`). `toolbar` is the name of the toolbar ("Text formatting"); the `label` property overrides it.

## Icons

An icon is a name of dot-stash's icon set: the text editing icons of dot-stash 0.4.0 (`bold`, `italic`, `underline`, `strikethrough`, `heading`, `heading-1` to `heading-3`, `list-bullet`, `list-ordered`, `blockquote`, `code`, `code-block`, `unlink`, `undo`, `redo`, `image`, `horizontal-rule`, `grip`, `text-type`, `pilcrow`, `indent`, `outdent`, the `align-*` icons, `clear-format`, `subscript`, `superscript`, `mention`, `hash`, `screenplay`, `source-code`) and `link`. The stylesheet draws one class per name, `km-toolbar__icon--<name>`, with the SCSS engine of dot-stash (`ds-icon-content()`: a mask painted in the color of the text) from a list in `km-toolbar.scss`, which `icons.ts` repeats (a test compares them). A button whose icon is missing or not in that list shows its label as text. The icon is `aria-hidden`; the label is the name of the button, hidden on the screen when the icon is shown.

## Mobile

`layout="auto"` (default) is the mobile layout on a touch screen (`(pointer: coarse)`) and when the toolbar is narrower than `mobile-width` (480 CSS pixels; measured with a `ResizeObserver`, so it follows the container). `layout="mobile"` and `layout="desktop"` force one. The mobile toolbar has the class `km-toolbar--mobile`: one row that scrolls sideways (no wrapping), buttons of at least 44 × 44 CSS pixels, and menus that are as wide as the viewport, placed against their button on the side that has more room, never taller than that room (they scroll).

### Docking above the keyboard

`dock="keyboard"` (default `none`) keeps the toolbar in reach while the user types on a touch screen. While the editor, its toolbar or its prompt has the focus (the focus session of the editor) and the screen is a touch one (`(pointer: coarse)`), the toolbar is fixed (`km-toolbar--docked`) to the bottom of the visual viewport, so it sits just above the on-screen keyboard: it follows `window.visualViewport` (its `resize` and `scroll` events) with `position: fixed`, the width of the viewport and a transform, and its menus open above it. The room it took in the page is kept (an empty `km-toolbar__spacer` of its height takes its place while it is docked), so that nothing moves when it docks or when the focus leaves and it goes back to its place. Without `window.visualViewport`, or on a screen with a mouse, nothing breaks: the toolbar is fixed to the bottom of the window, or stays in the flow. The theme gives a docked toolbar a shadow on its top edge (`--km-toolbar-dock-shadow`); its stacking is `--km-toolbar-dock-z-index`.

## Keyboard

[WAI-ARIA toolbar pattern](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/) and [menu button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/).

| Key                             | Action                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Alt+F10 (in the editor)         | Moves the focus to the toolbar: to its button in the Tab order                                                            |
| Escape (in the toolbar)         | Gives the focus back to the editor; with a menu open, closes it                                                           |
| Right, Left                     | Next, previous button (mirrored in a right-to-left page); from the last to the first; the unavailable buttons are skipped |
| Home, End                       | First, last available button                                                                                              |
| Enter, Space                    | Runs the command; on a menu button, opens the menu                                                                        |
| Down, Up (on a menu button)     | Opens the menu, on its first, last item                                                                                   |
| Down, Up, Home, End (in a menu) | Move between the items (the unavailable ones are skipped); a letter goes to the next item that starts with it             |
| Enter, Space (on a menu item)   | Runs the command, closes the menu, and gives the focus to the editor                                                      |
| Escape (in a menu)              | Closes the menu and gives the focus back to its button                                                                    |
| Tab (in a menu)                 | Closes the menu; the focus goes on from its button                                                                        |

## Accessibility

- **Toolbar**: `role="toolbar"` named by `label` or `labels.toolbar`, `aria-controls` the editable element of the editor (it has an id). One Tab stop (roving `tabindex`): the button that had the focus last, else the first available one. A button that is unavailable is `aria-disabled` and stays focusable, as the pattern recommends; the arrow keys skip it.
- **Buttons**: a name (the label; the icon is `aria-hidden`); `aria-pressed` for a toggle command; `aria-keyshortcuts` from the key bindings of the type (`Mod` is `Meta` on Apple platforms, `Control` elsewhere: `Meta+B`, `Control+Shift+8`); the `title` is the label and the key binding as a person reads it (`Bold (Ctrl+B)`, `Bold (⌘B)`). The `title` is the tooltip: dot-stash's `ds-tooltip` is not used (see below).
- **Groups, separators**: `role="group"` named by the label of the group; `role="separator"` (`aria-orientation="vertical"`).
- **Menu button**: `aria-haspopup="menu"`, `aria-expanded`, `aria-controls` the menu; named by the group's label, with the active item after it (`Block type: Heading 2`). The menu is a `role="menu"` of `menuitemradio` (`aria-checked`) for toggle commands and `menuitem` for the others, named by the group.

## Styling

- **Classes**: `km-toolbar` on `<km-toolbar>`, `km-toolbar--mobile`, `km-toolbar--docked` (while `dock="keyboard"` fixes it above the keyboard), `km-toolbar__spacer` (the room a docked toolbar keeps); `km-toolbar__group`, `km-toolbar__separator`, `km-toolbar__button` (the state is in `aria-pressed` and `aria-disabled`), `km-toolbar__icon` and `km-toolbar__icon--<name>`, `km-toolbar__label` (`--hidden` while an icon is shown), `km-toolbar__menu-wrapper`, `km-toolbar__menu-button`, `km-toolbar__chevron`, `km-toolbar__menu` (`--above`), `km-toolbar__menu-item`, `km-toolbar__shortcut`.
- **Structure** (`km-toolbar.scss`): layout, sizes, focus ring and states only; the theme of the page (KM-08) gives the look. The defaults are system colors.
- **Icons**: the images of the icons are custom properties, `--ds-icons-<name>`, written on `:root` by the stylesheet (`ds-icon-tokens()`), as dot-stash recommends for a page stylesheet; a stylesheet that loads after it can replace one.
- **Theme**: `k-meleon/dist/css/k-meleon.css` (see the [README](../../../README.md#theming)) sets the colors, radii and focus outline below from the tokens of dot-stash, light and dark, and the look of the separators, the shortcuts and the disabled hover. The properties are declared on `km-toolbar` with no specificity: a page overrides one with a rule on `km-toolbar`.
- **Custom properties**: `--km-toolbar-gap` (`0.25rem`), `--km-toolbar-padding`, `--km-toolbar-color`, `--km-toolbar-background`, `--km-toolbar-separator-color`, `--km-toolbar-separator-margin`, `--km-toolbar-button-size` (`2rem`), `--km-toolbar-touch-size` (`44px`, the mobile buttons), `--km-toolbar-dock-z-index` (`1000`) and `--km-toolbar-dock-shadow` (docked above the keyboard), `--km-toolbar-button-padding`, `--km-toolbar-button-radius`, `--km-toolbar-button-background`, `--km-toolbar-button-hover-background`, `--km-toolbar-button-pressed-background`, `--km-toolbar-button-pressed-border-color`, `--km-toolbar-disabled-opacity` (`0.45`), `--km-toolbar-focus-outline` (`2px solid Highlight`), `--km-toolbar-focus-outline-offset`, `--km-toolbar-menu-background`, `--km-toolbar-menu-color`, `--km-toolbar-menu-border-color`, `--km-toolbar-menu-radius`, `--km-toolbar-menu-shadow`, `--km-toolbar-menu-padding`, `--km-toolbar-menu-min-width`, `--km-toolbar-menu-z-index`.

## dot-stash

`<km-toolbar>` draws its icons with dot-stash's SCSS engine (a load path of Sass: `node_modules` in `stencil.config.ts`). It uses none of the `ds-*` components: `ds-toggle` and `ds-trigger` manage their own role, focus and keys (and a disabled `ds-toggle` leaves the tab order, where a toolbar keeps its unavailable buttons focusable); `ds-combo` and `ds-select` are listboxes, not menus; `ds-tooltip` wraps its content, takes the Escape key (the toolbar needs it) and would be cut by the row that scrolls in the mobile layout; `ds-scroller` would add a wrapper to what native scrolling and `focus()` already do.

<!-- Auto Generated Below -->


## Overview

The toolbar of an editor, generated from the `toolbar` of its active text type, with its commands and key bindings
(WAI-ARIA toolbar pattern). Connect it with `for="<id of the editor>"` or the `editor` property, or let the editor render it
(`<km-editor toolbar>`). It follows the editor: its text type (the buttons are built again), its selection and content (a toggle
button is pressed where its command is on, a button is unavailable where its command cannot run), and `readonly`, `disabled`
and `mode` (a command that keeps the content, such as print, stays available in a read-only editor and in the source view). A click runs the command and leaves the focus and selection in the editor; one Tab stop, the arrow keys, Home and
End move between the buttons; Alt+F10 in the editor moves the focus to the toolbar, Escape in the toolbar gives it back.
Light DOM, as every component of dot-stash: the theme styles it from the page; the icons are the ones of dot-stash.

## Properties

| Property      | Attribute      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Type                              | Default     |
| ------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------- |
| `dock`        | `dock`         | Where the toolbar sits while the user types. `none` (default): in the flow of the page. `keyboard`: on a touch screen (`(pointer: coarse)`), while the editor, its toolbar or its prompt has the focus, the toolbar is fixed to the bottom of the visual viewport, just above the on-screen keyboard (it follows `window.visualViewport`), and the space it left in the page is kept, so that nothing moves; when the focus leaves, it goes back to its place. Without `window.visualViewport` it is fixed to the bottom of the window. | `"keyboard" \| "none"`            | `'none'`    |
| `editor`      | --             | The editor to connect to, as an element (it comes before `for`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `HTMLKmEditorElement`             | `undefined` |
| `for`         | `for`          | The id of the `<km-editor>` to connect to, in the same document or shadow root; it can be added to the page after the toolbar.                                                                                                                                                                                                                                                                                                                                                                                                          | `string`                          | `undefined` |
| `label`       | `label`        | The accessible name of the toolbar. Default: the text `toolbar` of `labels` ("Text formatting").                                                                                                                                                                                                                                                                                                                                                                                                                                        | `string`                          | `undefined` |
| `labels`      | `labels`       | The texts of the toolbar, as an object or a JSON string: the label keys of the buttons and groups of the text type (`{"bold": "Gras", "formatting": "Mise en forme"}`) and `toolbar`, over the `labels` of the editor, then the English texts of the text type and of the standard vocabulary.                                                                                                                                                                                                                                          | `EditorLabels \| string`          | `{}`        |
| `layout`      | `layout`       | `auto` (default): a mobile toolbar on a touch screen (`(pointer: coarse)`) or when it is narrower than `mobile-width`; `desktop` or `mobile` force one. The mobile toolbar is one row that scrolls sideways, with touch targets of 44 × 44 pixels and menus that fit the viewport (`km-toolbar--mobile`).                                                                                                                                                                                                                               | `"auto" \| "desktop" \| "mobile"` | `'auto'`    |
| `mobileWidth` | `mobile-width` | The width in CSS pixels under which an `auto` toolbar is a mobile one. Default 480.                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `number`                          | `480`       |


## Dependencies

### Used by

 - [km-block-builder](../km-block-builder)
 - [km-editor](../km-editor)

### Graph
```mermaid
graph TD;
  km-block-builder --> km-toolbar
  km-editor --> km-toolbar
  style km-toolbar fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*
