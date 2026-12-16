// The icons of the toolbar: the text editing icons of dot-stash 0.4.0, `link`, and the chevron of a menu button. The
// stylesheet (km-toolbar.scss) draws one class per name, `km-toolbar__icon--<name>`, from the same list: a test compares them.

/** The names of the icons `<km-toolbar>` draws, as dot-stash's icon set (`$icons` of its SCSS engine) names them. */
export const TOOLBAR_ICONS: readonly string[] = [
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'heading',
  'heading-1',
  'heading-2',
  'heading-3',
  'list-bullet',
  'list-ordered',
  'blockquote',
  'code',
  'code-block',
  'unlink',
  'undo',
  'redo',
  'image',
  'horizontal-rule',
  'grip',
  'text-type',
  'pilcrow',
  'indent',
  'outdent',
  'align-left',
  'align-center',
  'align-right',
  'align-justify',
  'clear-format',
  'subscript',
  'superscript',
  'mention',
  'hash',
  'screenplay',
  'source-code',
  'link',
  'angle-down',
];

/** Whether the toolbar can draw an icon: a button whose icon is not one shows its label as text. */
export const isToolbarIcon = (name: string | undefined): name is string => !!name && TOOLBAR_ICONS.includes(name);
