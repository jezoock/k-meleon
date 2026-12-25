// The upload of a file the user picked, dropped or pasted into an image, by the host (docs/adr/0009-base-blocks.md, "Upload"),
// without the DOM. The builder never stores a file: it gives it to the host, and keeps the URL the host answers, when
// `isSafeUrl()` accepts it. A pending or failed upload is a state of the component, by block id: it is no part of the tree, so
// no step of the history holds it.

import { lineValue } from '../../core/attrs';
import type { BlockAttrs, BlockType } from '../../core/blocks';
import { isSize } from '../../core/blocks/html/nodes';
import type { JsonValue } from '../../core/document';
import { MAX_URL_LENGTH, isSafeUrl } from '../../core/url';

/** What the upload of the host gets besides the file. */
export interface BlockUploadContext {
  /** Aborted when the upload is cancelled, or no longer wanted: the block is gone, or has another image. */
  signal: AbortSignal;
}

/** What the upload of the host answers: the URL the image is served at, and what else it knows. */
export type BlockUploadResult = string | { url: string; alt?: string; width?: number; height?: number };

/** The upload of the host: stores a file and answers where it is served. It rejects when it fails. */
export type BlockUpload = (file: File, context: BlockUploadContext) => Promise<BlockUploadResult>;

/**
 * The attributes the answer of an upload gives an image of a type, or `undefined` when its URL is refused: not a string,
 * empty, longer than a URL, or not safe (`javascript:`, `data:`, `blob:`… are not). The size, when it is a positive integer
 * of at most 100 000, as the static HTML takes it (any other is dropped); the
 * alternative text only where the block has none.
 */
export const uploadedAttrs = (result: unknown, type: BlockType | undefined, attrs: BlockAttrs): Record<string, JsonValue> | undefined => {
  const given = typeof result === 'object' && result !== null ? (result as Exclude<BlockUploadResult, string>) : undefined;
  const url = typeof result === 'string' ? result : given?.url;
  if (typeof url !== 'string' || !url.trim() || url.length > MAX_URL_LENGTH || !isSafeUrl(url)) return undefined;
  const set: Record<string, JsonValue> = { src: url };
  const specs = type?.attrs ?? {};
  for (const name of ['width', 'height'] as const) {
    if (!(name in specs)) continue;
    const size = given?.[name];
    // The size of the former image is not that of this one.
    set[name] = isSize(size) ? size : (specs[name].default as JsonValue);
  }
  const alt = lineValue(given?.alt);
  if ('alt' in specs && alt && !attrs.alt) set.alt = alt;
  return set;
};

/** Whether a file is one an image takes. */
export const isImageFile = (file: File): boolean => /^image\//i.test(file.type);

/** What an upload of a block is now. */
export interface UploadState {
  status: 'pending' | 'failed' | 'refused';
  file: File;
}

interface Entry extends UploadState {
  controller: AbortController;
  /** The `src` of the block when the upload started: another one since means the answer is no longer wanted. */
  src: JsonValue | undefined;
}

/** The uploads of a builder, one at most for a block. */
export class Uploads {
  private readonly entries = new Map<string, Entry>();

  /** `changed` is called when the state of a block changes. */
  constructor(private readonly changed: () => void) {}

  get(id: string): UploadState | undefined {
    return this.entries.get(id);
  }

  /** How many uploads are pending: those whose answer is waited for. */
  get pending(): number {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.status === 'pending') count++;
    return count;
  }

  /**
   * Gives a file to the upload of the host. `done` gets its answer, unless the upload was cancelled or replaced since: it
   * says whether it took it (`false`: refused). `failed` is called when it rejects.
   */
  start(id: string, file: File, src: JsonValue | undefined, upload: BlockUpload, done: (result: unknown) => boolean, failed: () => void): void {
    this.entries.get(id)?.controller.abort();
    const entry: Entry = { status: 'pending', file, src, controller: new AbortController() };
    this.entries.set(id, entry);
    this.changed();
    const settle = (status: 'failed' | 'refused' | undefined) => {
      if (status) entry.status = status;
      this.changed();
    };
    // The host may throw instead of rejecting.
    new Promise<BlockUploadResult>(resolve => resolve(upload(file, { signal: entry.controller.signal }))).then(
      result => {
        if (this.entries.get(id) !== entry) return;
        // Gone before `done`, which changes the tree and prunes the uploads.
        this.entries.delete(id);
        if (done(result)) settle(undefined);
        else {
          this.entries.set(id, entry);
          settle('refused');
        }
      },
      () => {
        if (this.entries.get(id) !== entry) return;
        settle('failed');
        failed();
      },
    );
  }

  /** Forgets the upload of a block, aborting it. */
  cancel(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.controller.abort();
    this.changed();
  }

  /** Cancels those whose block is gone or has another `src` since: `srcOf` gives the one a block has, `null` without the block. */
  keep(srcOf: (id: string) => JsonValue | undefined | null): number {
    return this.cancelWhere((id, entry) => {
      const src = srcOf(id);
      return src === null || src !== entry.src;
    });
  }

  /** Cancels the pending ones: a failed or refused one stays, with its file, to be tried again. */
  abortPending(): number {
    return this.cancelWhere((_id, entry) => entry.status === 'pending');
  }

  /** Cancels every upload. */
  clear(): number {
    return this.cancelWhere(() => true);
  }

  /** Cancels those `which` picks, and counts those that were pending: what the builder tells the user of. */
  private cancelWhere(which: (id: string, entry: Entry) => boolean): number {
    let pending = 0;
    for (const [id, entry] of [...this.entries]) {
      if (!which(id, entry)) continue;
      if (entry.status === 'pending') pending++;
      this.cancel(id);
    }
    return pending;
  }
}
