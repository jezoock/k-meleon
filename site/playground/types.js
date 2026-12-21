// The text types of examples/text-types/, registered for the playground. scripts/build-site.mjs bundles this module (they are
// TypeScript) into the one the page loads; `k-meleon` is the package as built, whose registry the editors of the page share.

import { registerTextType } from 'k-meleon';
import { bbcode } from '../../examples/text-types/bbcode';
import { wiki } from '../../examples/text-types/wiki';

registerTextType(bbcode);
registerTextType(wiki);
