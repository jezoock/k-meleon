import { join } from 'node:path';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

// The theme (scss/themes/default) compiled with Sass, and the contrast (WCAG 2.2) of the pairs of colors it sets, in both modes. The
// colors are resolved from the compiled CSS: `--km-color-<role>: var(--ds-color-…)` against the tokens the theme writes itself.

const root = join(__dirname, '../../..');
const { css } = compile(join(root, 'scss/themes/default/index.scss'), { loadPaths: [join(root, 'node_modules')] });

/** The custom properties declared by the first rule with this selector (the one with `--km-color-` roles for `:where(:root)`). */
function declarations(selector: string, containing: string): Map<string, string> {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) => sel.trim() === selector && body.includes(containing));
  const result = new Map<string, string>();
  for (const [, , body] of rules) {
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      result.set(name, value.trim());
    }
  }
  return result;
}

const tokens = declarations(':where(:root)', '--ds-color-gray-white');
const modes = {
  light: declarations('.km-theme-light', '--km-color-surface'),
  dark: declarations('.km-theme-dark', '--km-color-surface'),
};

/** A custom property's final color: `var(--a)` chains followed through the mode's roles, then the tokens. */
function resolve(mode: 'light' | 'dark', name: string, depth = 0): string {
  const value = modes[mode].get(name) ?? tokens.get(name);
  if (value === undefined || depth > 10) {
    throw new Error(`Unresolved ${name}`);
  }
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference) {
    return resolve(mode, reference[1], depth + 1);
  }
  // `color-mix(in srgb, <color> <percent>%, <color>)`: the colors of the roles that mix two tokens.
  const mix = /^color-mix\(in srgb,\s*(var\(--[\w-]+\)|#[0-9a-f]{3,6})\s+(\d+)%,\s*(var\(--[\w-]+\)|#[0-9a-f]{3,6})\)$/i.exec(value);
  if (mix) {
    const color = (part: string) => (part.startsWith('var(') ? resolve(mode, part.slice(4, -1), depth + 1) : part);
    const [first, second] = [rgb(color(mix[1])), rgb(color(mix[3]))];
    const share = Number(mix[2]) / 100;
    return `#${first
      .map((channel, index) =>
        Math.round(channel * share + second[index] * (1 - share))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  }
  return value;
}

/** [r, g, b] of #rrggbb or #rgb. */
function rgb(color: string): [number, number, number] {
  let hex = color.replace('#', '');
  if (hex.length === 3) {
    hex = [...hex].map(c => c + c).join('');
  }
  expect(hex, `a hex color: ${color}`).toMatch(/^[0-9a-f]{6}$/i);
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map(channel => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const role = (name: string) => `--km-color-${name}`;

// [foreground role, background role, minimum ratio, what it is]
const pairs: [string, string, number, string][] = [
  ['text', 'surface', 4.5, 'text of the editor'],
  ['text', 'surface-alt', 4.5, 'text of the toolbar'],
  ['text', 'hover', 4.5, 'text of a hovered button'],
  ['text', 'pressed', 4.5, 'text of a pressed button'],
  ['text', 'menu-background', 4.5, 'text of a menu'],
  ['text', 'readonly-background', 4.5, 'text of a read-only editor'],
  ['text-muted', 'surface', 4.5, 'placeholder'],
  ['text-muted', 'surface-alt', 4.5, 'shortcuts and placeholder in a disabled editor'],
  ['text-muted', 'menu-background', 4.5, 'shortcuts in a menu'],
  ['link', 'surface', 4.5, 'link'],
  ['link', 'surface-alt', 4.5, 'link on the alternative surface'],
  ['link', 'code-background', 4.5, 'link in a code block'],
  ['link', 'code-background', 4.5, 'linked entity (a mention)'],
  ['link', 'readonly-background', 4.5, 'link in a read-only editor'],
  ['link', 'menu-background', 4.5, 'link in the dialog'],
  ['text', 'code-background', 4.5, 'code'],
  ['text', 'surface-alt', 4.5, 'the source view'],
  ['text-muted', 'surface-alt', 4.5, 'placeholder of the source view'],
  ['caret', 'surface-alt', 3, 'caret of the source view'],
  ['accent', 'surface-alt', 3, 'focus ring on the source view'],
  ['selection-text', 'selection-background', 4.5, 'selected text'],
  ['border', 'surface', 3, 'border of the editor'],
  ['border', 'menu-background', 3, 'border of a menu'],
  ['accent', 'surface', 3, 'focus ring on the editor'],
  ['accent', 'surface-alt', 3, 'focus ring of a button'],
  ['accent', 'menu-background', 3, 'focus ring of a menu item'],
  ['pressed-border', 'surface-alt', 3, 'border of a pressed button on the toolbar'],
  ['pressed-border', 'pressed', 3, 'border of a pressed button on its fill'],
  ['invalid', 'surface', 3, 'border of an invalid editor'],
  ['invalid', 'menu-background', 3, 'border of an invalid field of the dialog'],
  ['border', 'surface-alt', 3, 'border of the buttons of the dialog'],
  ['text', 'surface-alt', 4.5, 'text of the buttons of the dialog'],
  ['caret', 'surface', 3, 'caret'],
  ['text', 'hover', 4.5, 'the active suggestion of an autocompletion'],
  ['accent', 'hover', 3, 'focus ring of the active suggestion'],
  ['text-muted', 'menu-background', 4.5, 'description of a suggestion'],
  ['link', 'surface', 4.5, 'the query of an autocompletion'],
];

describe('theme', () => {
  it('declares the roles in both modes', () => {
    expect([...modes.light.keys()].sort()).toEqual([...modes.dark.keys()].sort());
    expect(modes.light.size).toBeGreaterThan(15);
  });

  it('writes the tokens it reads, with no specificity, so that the page can override them', () => {
    expect(tokens.size).toBeGreaterThan(50);
    expect(css).not.toMatch(/--ds-colorset-|--ds-icons-|--ds-bp-/);
  });

  for (const mode of ['light', 'dark'] as const) {
    describe(mode, () => {
      it('has a link color that is not the color of the text (at least 2:1 between them), as well as readable', () => {
        expect(contrast(resolve(mode, role('link')), resolve(mode, role('text')))).toBeGreaterThanOrEqual(2);
      });

      it('reads the link color of the content from the role', () => {
        expect(css).toMatch(/--km-content-link-color:\s*var\(--km-color-link\)/);
      });

      for (const [foreground, background, minimum, label] of pairs) {
        it(`${label}: ${foreground} on ${background}, at least ${minimum}:1`, () => {
          const ratio = contrast(resolve(mode, role(foreground)), resolve(mode, role(background)));
          expect(ratio).toBeGreaterThanOrEqual(minimum);
        });
      }
    });
  }
});
