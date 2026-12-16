import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';

// The standalone custom elements, one module per tag: define the tags the app uses. The theme of k-meleon is in the
// `styles` of angular.json.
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

bootstrapApplication(App).catch(error => console.error(error));
