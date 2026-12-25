// The texts of the block builder: label keys resolved as the editor resolves its `labels` (the host's translations first,
// then the English texts below). The keys start with `block` so that one table (`k-meleon/labels/fr`) translates the
// builder, its editors and their toolbars without two meanings for one key. The labels of the block types are their names
// (`paragraph`, `heading`), over the `label` of the type.

import type { EditorLabels } from '../../core';
import type { BlockType } from '../../core/blocks';
import type { JsonValue } from '../../core/document';
import { resolveText } from '../km-toolbar/labels';
import type { LabelTable } from '../km-toolbar/labels';

/** The English texts of the builder. `{name}` stands for a value the builder gives (see each key). */
export const BLOCK_BUILDER_LABELS = {
  // The list of the blocks (its accessible name), and the instructions of each block (its description).
  blockList: 'Blocks',
  blockInstructions:
    'Up and Down arrows go to the previous and next block. To move this block, press Space or Enter, then the arrow keys; press Space or Enter again to drop it, or Escape to cancel.',
  // What the list of blocks tells while a block is moved with the keyboard or dragged: `{label}` is the block, `{index}` its
  // position from 1, `{count}` the number of blocks of its list.
  blockGrabbed: '{label} picked up, position {index} of {count}.',
  blockMovedTo: '{label} moved to position {index} of {count}.',
  blockDropped: '{label} dropped at position {index} of {count}.',
  blockCancelled: '{label} back to position {index} of {count}.',
  // The name of a block in the list: `{type}` the label of its type, `{text}` the start of its text.
  blockWithText: '{type}: {text}',
  // The block toolbar, and its actions.
  blockToolbar: 'Block tools',
  blockHandle: 'Drag to move',
  blockMoveUp: 'Move up',
  blockMoveDown: 'Move down',
  // The same for blocks side by side (columns): towards the left or the right of the screen.
  blockMoveLeft: 'Move left',
  blockMoveRight: 'Move right',
  blockMoveTo: 'Move to…',
  blockDuplicate: 'Duplicate',
  blockDelete: 'Delete',
  // An action of the toolbar the rules refuse (its button is unavailable).
  blockDuplicateRefused: '{label} cannot be duplicated here.',
  blockDeleteRefused: '{label} cannot be deleted here.',
  blockTransform: 'Transform to…',
  blockInsertAfter: 'Add a block after',
  // The inserters ("+"): at the end of a list, before a block (`{label}`), at the end of a container (`{label}`).
  blockInsert: 'Add a block',
  blockInsertBefore: 'Add a block before {label}',
  blockInsertIn: 'Add a block to {label}',
  blockInsertNone: 'No block can go here',
  // The targets of "Move to…": the top level, a numbered block (`{type} {index}`: "Column 2"), a block in another ("Column 2 of
  // Columns 1"), and the menu when there is nowhere to go.
  blockTopLevel: 'Top level',
  blockNumbered: '{type} {index}',
  blockIn: '{block} of {parent}',
  // The name of a column, among the columns: `{index}` from 1, `{count}` how many there are.
  blockColumnNumbered: '{type} {index} of {count}',
  blockNoTarget: 'Nowhere to move',
  blockNoTransform: 'No other type',
  // A block the builder cannot read: `{type}` is the name of its type.
  blockUnknown: 'Unknown block “{type}”',
  blockUnknownHint: 'This block cannot be edited here. It is kept as it is.',
  // What the builder tells (a polite live region): `{label}` the block, `{target}` where it went, `{type}` its new type.
  blockAdded: '{label} added.',
  blockMoved: '{label} moved to {target}.',
  blockMovedUp: '{label} moved up, position {index} of {count}.',
  blockMovedDown: '{label} moved down, position {index} of {count}.',
  blockMovedLeft: '{label} moved left, position {index} of {count}.',
  blockMovedRight: '{label} moved right, position {index} of {count}.',
  blockDuplicated: '{label} duplicated.',
  blockDeleted: '{label} deleted.',
  blockTransformed: '{label} transformed to {type}.',
  // The confirmation of a transform that loses content: `{type}` is the target type.
  blockTransformTo: 'Transform to {type}',
  blockTransformLoss: 'Transforming to {type} loses content:',
  blockTransformConfirm: 'Transform',
  // Undo and redo: the toolbar of the history, and what was undone or redone (`{label}` the block concerned).
  blockHistory: 'History',
  blockUndo: 'Undo',
  blockRedo: 'Redo',
  blockUndone: 'Undone: {label}.',
  blockRedone: 'Redone: {label}.',
  blockUndoneAll: 'Undone.',
  blockRedoneAll: 'Redone.',
  // "+" before the selected block, in its toolbar.
  blockInsertPrevious: 'Add a block before',
  // Enter and Backspace across blocks: `{label}` the block joined to the one before it.
  blockJoined: '{label} joined to the block before it.',
  // `{label}` the block split at the caret.
  blockSplit: '{label} split in two.',
  // The "/" menu: its name, and how many blocks the filter keeps.
  blockSlash: 'Blocks to add',
  blockSlashCount: '{count} blocks to add.',
  // The settings of a block: `{label}` the block.
  blockSettings: 'Block settings',
  blockSettingsOf: 'Settings of {label}',
  blockSettingsClose: 'Close',
  blockSettingsNone: 'This block has no settings.',
  blockTextType: 'Text type',
  blockSettingInvalid: 'This value is not allowed.',
  // The number of the columns of a `columns` block: the field of its settings, and what is told once changed.
  blockColumnCount: 'Number of columns',
  blockColumnsChanged: '{label}: {count} columns.',
  // The image: without a source, and its buttons.
  blockImageEmpty: 'No image yet.',
  blockImageSource: 'Add an image address',
  blockImageUpload: 'Upload an image',
  blockImageReplace: 'Replace the image',
  // The upload of a file by the host: `{name}` is the file.
  blockUploading: 'Uploading {name}…',
  blockUploaded: '{name} uploaded.',
  blockUploadCancel: 'Cancel upload',
  blockUploadCancelled: 'Upload cancelled.',
  blockUploadFailed: 'The upload of {name} failed.',
  blockUploadRefused: 'The address the upload of {name} gave is not allowed.',
  blockUploadRetry: 'Try again',
  blockUploadDismiss: 'Dismiss',
  // Why the builder is invalid while an upload is pending.
  blockUploadPending: 'An image is still uploading.',
  // Files brought where no image can go.
  blockImageNotAllowed: 'Images cannot be added here.',
} as const satisfies Record<string, string>;

/** A key of the builder's own texts. */
export type BlockBuilderLabelKey = keyof typeof BLOCK_BUILDER_LABELS;

/** Puts values in a template: `{name}` → `values.name`; a name without a value stays as it is. */
export const formatText = (template: string, values: Readonly<Record<string, string | number>> = {}): string =>
  template.replace(/\{([\w-]+)\}/g, (match, name: string) => (Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match));

/** A text of the builder: the host's `labels` first, then the English text, with its values. */
export const builderText = (labels: EditorLabels, key: BlockBuilderLabelKey, values?: Readonly<Record<string, string | number>>): string =>
  formatText(resolveText([key], [labels as LabelTable, BLOCK_BUILDER_LABELS], BLOCK_BUILDER_LABELS[key]), values);

/**
 * The label of a block type: the host's text for `blockType.<name>`, else for its name (`paragraph`), else the `label` of the
 * type, else its name. The first key is for a name that means something else to an editor (`code`, its inline mark).
 */
export const typeLabel = (labels: EditorLabels, name: string, type: BlockType | undefined): string =>
  resolveText([`blockType.${name}`, name], [labels as LabelTable], type?.label || name);

/**
 * The label of a value of an enumeration (the settings of a block): the host's text for `<type>.<name>.<value>`, else for
 * `<name>.<value>`, as for the label of the attribute; else the value as it is (`—` for none or an empty string).
 */
export const valueLabel = (labels: EditorLabels, type: string, name: string, value: JsonValue): string => {
  const text = value === null ? '' : String(value);
  return resolveText([`${type}.${name}.${text}`, `${name}.${text}`], [labels as LabelTable], text || '—');
};

/** The start of a text, on one line: what names a text block in the list (at most `max` characters, with an ellipsis). */
export const excerpt = (text: string, max = 40): string => {
  const line = text
    .slice(0, max * 4)
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** The texts of the lists (`ds-sortable`'s `labels`) from the builder's. */
export const sortableLabels = (labels: EditorLabels) => ({
  instructions: builderText(labels, 'blockInstructions'),
  grabbed: builderText(labels, 'blockGrabbed'),
  moved: builderText(labels, 'blockMovedTo'),
  dropped: builderText(labels, 'blockDropped'),
  cancelled: builderText(labels, 'blockCancelled'),
});
