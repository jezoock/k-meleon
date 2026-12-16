// Registering a text type, before the editors load (this script runs before the one of k-meleon). `plain` is always there, and
// has no toolbar buttons (so its <km-toolbar> stays hidden): this registers `notes`, plain text with undo and redo buttons.
// These two modules are the files of the package; no bundler is needed, they import nothing else.
import { registerTextType } from './node_modules/k-meleon/dist/index.js';
import plain from './node_modules/k-meleon/dist/text-types/plain.js';

registerTextType({
  ...plain,
  name: 'notes',
  label: 'Notes',
  toolbar: [
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
});

// A loader instead of an object: the module is fetched when an editor first uses the type.
//   registerTextType('markdown', () => import('./node_modules/k-meleon/dist/text-types/markdown.js'));
