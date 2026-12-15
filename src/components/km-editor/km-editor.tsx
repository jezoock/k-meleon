import { Component, Host, Prop, h } from '@stencil/core';

/**
 * PLACEHOLDER: this component only shows its `value` as text. KM-03 replaces it with the real editor (ProseMirror).
 * Light DOM, as every component of dot-stash: the theme styles it from the page.
 */
@Component({
  tag: 'km-editor',
  styleUrl: 'km-editor.scss',
  shadow: false,
})
export class KmEditor {
  /** The text of the editor. */
  @Prop() value: string = '';

  render() {
    return (
      <Host class="km-editor">
        <div class="km-editor__surface">{this.value}</div>
      </Host>
    );
  }
}
