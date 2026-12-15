// Text types written against the contracts of src/core, to show that they can express them (KM-02). Test-only: not in
// the build. KM-10 to KM-22 write the real ones in src/types/.

import { bbcode } from './bbcode';
import { blockBuilder } from './block-builder';
import { html } from './html';
import { markdown } from './markdown';
import { htmlWithMentions, markdownWithMentions } from './mentions';
import { plain } from './plain';
import { rtf } from './rtf';
import { screenplay } from './screenplay';

export { bbcode, blockBuilder, html, htmlWithMentions, markdown, markdownWithMentions, plain, rtf, screenplay };

/** Every fixture. */
export const textTypes = [plain, markdown, html, rtf, bbcode, screenplay, blockBuilder, markdownWithMentions, htmlWithMentions];

/** The fixtures that are data only (no function): they survive JSON. */
export const dataOnlyTextTypes = [plain, markdown, html, rtf, bbcode, blockBuilder, markdownWithMentions, htmlWithMentions];
