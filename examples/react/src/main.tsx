import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// The theme of k-meleon (colors, borders, focus ring, light and dark).
import 'k-meleon/dist/css/k-meleon.css';
import './example.css';

// The standalone custom elements, one module per tag. Define them before the first render: React 19 sets a prop as a
// property only if the element already has it, and an element that is not defined yet only gets attributes.
import { defineCustomElement as defineKmEditor } from 'k-meleon/components/km-editor.js';
import { defineCustomElement as defineKmToolbar } from 'k-meleon/components/km-toolbar.js';
import { registerTextType } from 'k-meleon';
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
