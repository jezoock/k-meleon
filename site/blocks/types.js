// The block type of examples/blocks/, registered for the block builder page. scripts/build-site.mjs bundles this module (it
// is TypeScript) into the one the page loads; its copy of the block model shares the registry of the page with the builder's.

import { registerBlockType } from 'k-meleon/blocks';
import { callout, calloutLabelsFr } from '../../examples/blocks/callout';

registerBlockType(callout);
export { calloutLabelsFr };
