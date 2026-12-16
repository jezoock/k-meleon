// The theme of k-meleon (colors, borders, focus ring, light and dark). Bundled and fingerprinted by Vite.
import 'k-meleon/dist/css/k-meleon.css';
import './example.css';

// The standalone custom elements: one module per tag, so the bundler includes only what the page uses. Nothing is
// defined by importing them: define each tag yourself.
import { defineCustomElement as defineKmEditor } from 'k-meleon/components/km-editor.js';
import { defineCustomElement as defineKmToolbar } from 'k-meleon/components/km-toolbar.js';
// The core: registerTextType() writes to the registry of the page. With this entry point nothing but `plain` is registered.
import { registerTextType } from 'k-meleon';
// A text type: its object is the default export and a named export (`plain`). Importing it registers nothing.
import plain from 'k-meleon/types/plain';

// Registering a text type: `plain` is always there, and has no toolbar buttons (so its <km-toolbar> stays hidden). This
// registers `notes`, plain text with undo and redo buttons. Register before the editors that use the type load, with the
// type object, or with a loader that fetches the module when an editor first uses it:
//
//   registerTextType('markdown', () => import('k-meleon/types/markdown'));
registerTextType({
  ...plain,
  name: 'notes',
  label: 'Notes',
  toolbar: [
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
});

defineKmEditor();
defineKmToolbar();

const editor = document.querySelector<HTMLKmEditorElement>('km-editor')!;
const bound = document.querySelector<HTMLElement>('#bound')!;
const submitted = document.querySelector<HTMLElement>('#submitted')!;

// The state of the page: the value of the editor.
let text = editor.value ?? '';
const show = () => (bound.textContent = text);
show();

// kmInput: each change by the user, with the new value in `detail.value`.
editor.addEventListener('kmInput', event => {
  text = event.detail.value;
  show();
});
// kmChange: the focus left the editor with another value, as the native `change` of a field.
editor.addEventListener('kmChange', event => console.log('kmChange', event.detail.value));

// A change from code: the `value` property (no kmInput, a new undo history).
// editor.value = 'Another text';

document.querySelector<HTMLFormElement>('#form')!.addEventListener('submit', event => {
  event.preventDefault();
  // The editor is form-associated: its form data has its value under `name`.
  submitted.textContent = String(new FormData(event.currentTarget as HTMLFormElement).get('message'));
});

const toggle = document.querySelector<HTMLButtonElement>('#theme-toggle')!;
toggle.addEventListener('click', () => {
  const dark = document.documentElement.classList.toggle('km-theme-dark');
  toggle.setAttribute('aria-pressed', String(dark));
});
