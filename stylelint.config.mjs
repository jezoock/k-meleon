// Stylelint (npm run lint:css) for the SCSS of src/: the standard SCSS configuration, adapted to the naming of the
// components (BEM-like classes, `--km-<name>` custom properties). Prettier formats the files.

const kebab = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';

/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard-scss'],
  rules: {
    // Classes: `km-<block>`, `km-<block>__<element>`, with a `--<modifier>` suffix or as a class of their own.
    'selector-class-pattern': [
      `^(?:${kebab}(?:__${kebab})?)?(?:--${kebab})?$`,
      { resolveNestedSelectors: true, message: selector => `Expected class "${selector}" to be km-<block>[__<element>][--<modifier>] or --<modifier>, in kebab-case` },
    ],
    'custom-property-pattern': [`^km-${kebab}$`, { message: name => `Expected custom property "${name}" to be --km-<name>, in kebab-case` }],
  },
};
