// How the builder draws the base blocks that are more than a label over their content (docs/adr/0009-base-blocks.md). Looked up
// by type name, for the base types only (renderers.ts). A value is untrusted input: every attribute is read as it may not be,
// and shown as text or as a checked attribute, never as markup.

import { h } from '@stencil/core';
import { isSize } from '../../core/blocks/html/nodes';
import { isSafeUrl } from '../../core/url';
import type { BlockRenderContext, BlockRenderer } from './renderers';
import type { LeafBlock } from '../../core/blocks';

const string = (value: unknown): string => (typeof value === 'string' ? value : '');
const size = (value: unknown): number | undefined => (isSize(value) ? value : undefined);

const action = (key: string, label: string, run: () => void) => (
  <button type="button" class="km-block-builder__action" key={key} data-image-action={key} onClick={run}>
    {label}
  </button>
);

const renderImage = (context: BlockRenderContext<LeafBlock>) => {
  const { block, file, readonly } = context;
  const src = string(block.attrs.src);
  const caption = string(block.attrs.caption);
  const shown = !!src && isSafeUrl(src);
  const upload = file?.upload;
  const name = upload?.file.name ?? '';
  const fill = (template: string) => template.replace('{name}', () => name);
  const actions =
    readonly || !file
      ? []
      : upload?.status === 'pending'
        ? [action('cancel', context.text('blockUploadCancel', 'Cancel upload'), () => file.cancel())]
        : upload
          ? [
              action('retry', context.text('blockUploadRetry', 'Try again'), () => file.retry()),
              action('dismiss', context.text('blockUploadDismiss', 'Dismiss'), () => file.cancel()),
            ]
          : [
              !shown && action('source', context.text('blockImageSource', 'Add an image address'), () => file.editSetting('src')),
              file.canUpload &&
                (!shown || file.selected) &&
                action('upload', shown ? context.text('blockImageReplace', 'Replace the image') : context.text('blockImageUpload', 'Upload an image'), () => file.choose()),
            ].filter(Boolean);
  return (
    <figure class="km-block-builder__image" key="image">
      {shown ? (
        // Not draggable: a drag from it moves the block, not a copy of the picture.
        <img key="picture" src={src} alt={string(block.attrs.alt)} width={size(block.attrs.width)} height={size(block.attrs.height)} draggable={false} />
      ) : (
        <p class="km-block-builder__image-empty" key="empty">
          {context.text('blockImageEmpty', 'No image yet.')}
        </p>
      )}
      {caption && <figcaption key="caption">{caption}</figcaption>}
      {upload && (
        <p class={{ 'km-block-builder__upload': true, '--error': upload.status !== 'pending' }} key="status">
          {upload.status === 'pending' && <span class="km-block-builder__spinner" aria-hidden="true"></span>}
          {fill(
            upload.status === 'pending'
              ? context.text('blockUploading', 'Uploading {name}…')
              : upload.status === 'failed'
                ? context.text('blockUploadFailed', 'The upload of {name} failed.')
                : context.text('blockUploadRefused', 'The address the upload of {name} gave is not allowed.'),
          )}
        </p>
      )}
      {actions.length > 0 && (
        <div class="km-block-builder__actions" key="actions">
          {actions}
        </div>
      )}
    </figure>
  );
};

export const BASE_RENDERERS: Readonly<Record<string, BlockRenderer>> = {
  heading: {
    classes: ({ block }) => (block.kind !== 'opaque' && typeof block.attrs.level === 'number' ? [`--level-${block.attrs.level}`] : []),
  },
  list: {
    hideLabel: true,
    container: ({ block }, list) => {
      const ordered = block.attrs.ordered === true;
      const start = block.attrs.start;
      return (
        <div
          class={{ 'km-block-builder__items': true, '--ordered': ordered }}
          key="items"
          // Read by the counter of the stylesheet, which numbers the items.
          style={{ '--km-block-builder-list-start': String(Number.isSafeInteger(start) ? (start as number) - 1 : 0) }}
        >
          {list}
        </div>
      );
    },
  },
  quote: {
    hideLabel: true,
    container: ({ block }, list) => (
      <div class="km-block-builder__quote" key="quote">
        {list}
        {string(block.attrs.citation) && (
          <p class="km-block-builder__citation" key="citation">
            — <cite>{string(block.attrs.citation)}</cite>
          </p>
        )}
      </div>
    ),
  },
  // As attributes: set as a property, `spellcheck` is left out where the element already reads `false` (Firefox), and the
  // editable text inside would be checked.
  code: {
    editorAttributes: { 'attr:spellcheck': 'false', 'attr:autocapitalize': 'off', 'attr:autocorrect': 'off' },
    classes: () => ['--code'],
  },
  separator: {
    leaf: () => <hr class="km-block-builder__separator" key="separator" />,
  },
  columns: { orientation: 'horizontal' },
  image: { leaf: renderImage },
};
