// The panel of the settings of the selected block: the fields of its attributes and, for a text block, its text type. What it
// shows is given; what the user commits goes back to the builder, which checks it and applies it (one change of the history
// for each). Every text is text, never markup: labels, choices and values come from block types and values.

import { h } from '@stencil/core';
import type { SettingField } from './settings';

export interface SettingsPanelProps {
  /** What the ids and keys of the fields start with: it changes when the fields are to be drawn anew (another block, an undo). */
  key: string;
  /** `side` (beside the blocks) or `sheet` (at the bottom of the screen). */
  layout: 'side' | 'sheet';
  title: string;
  closeLabel: string;
  /** Shown when the block has no settings. */
  noneLabel: string;
  fields: readonly (SettingField & { label: string; choiceLabels?: readonly string[]; error?: string })[];
  /** The text type of a text block, when it may have another one. */
  textType?: { label: string; value: string; options: readonly { value: string; label: string }[] };
  onCommit(field: SettingField, input: string | boolean): void;
  onTextType(value: string, select: HTMLSelectElement): void;
  onClose(): void;
}

export const renderSettingsPanel = (props: SettingsPanelProps) => {
  const { key, layout, fields, textType } = props;
  const commit = (field: SettingField) => (event: Event) => {
    const control = event.target as HTMLInputElement;
    props.onCommit(field, field.kind === 'checkbox' ? control.checked : control.value);
  };
  return (
    <div
      class={`km-block-builder__settings km-block-builder__settings--${layout}`}
      key="settings"
      role="dialog"
      aria-label={props.title}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      <div class="km-block-builder__settings-content" key={key}>
        <div class="km-block-builder__settings-header">
          <p class="km-block-builder__settings-title">{props.title}</p>
          <button
            type="button"
            class="km-block-builder__button km-block-builder__settings-close"
            aria-label={props.closeLabel}
            title={props.closeLabel}
            onClick={() => props.onClose()}
          >
            <span class="km-block-builder__icon km-block-builder__icon--cancel" aria-hidden="true"></span>
          </button>
        </div>
        {!fields.length && !textType && <p class="km-block-builder__settings-none">{props.noneLabel}</p>}
        {textType && (
          <div class="km-block-builder__field" key="text-type">
            <label class="km-block-builder__field-label" htmlFor={`${key}-text-type`}>
              {textType.label}
            </label>
            <select
              class="km-block-builder__input"
              id={`${key}-text-type`}
              data-setting="textType"
              onChange={(event: Event) => props.onTextType((event.target as HTMLSelectElement).value, event.target as HTMLSelectElement)}
            >
              {textType.options.map(option => (
                <option key={option.value} value={option.value} selected={option.value === textType.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {fields.map(field => {
          const id = `${key}-${field.name}`;
          const described = field.error ? { 'aria-invalid': 'true', 'aria-describedby': `${id}-error` } : {};
          return (
            <div class={`km-block-builder__field km-block-builder__field--${field.kind}`} key={field.name}>
              <label class="km-block-builder__field-label" htmlFor={id}>
                {field.label}
              </label>
              {field.kind === 'checkbox' ? (
                <input class="km-block-builder__checkbox" id={id} data-setting={field.name} type="checkbox" checked={field.checked} onChange={commit(field)} {...described} />
              ) : field.kind === 'select' ? (
                <select class="km-block-builder__input" id={id} data-setting={field.name} onChange={commit(field)} {...described}>
                  {field.choices?.map((_choice, index) => (
                    <option key={String(index)} value={String(index)} selected={field.text === String(index)}>
                      {field.choiceLabels?.[index]}
                    </option>
                  ))}
                </select>
              ) : (
                // A text field, also for a number: a native number field with what is not one in it reads as empty.
                <input
                  class="km-block-builder__input"
                  id={id}
                  data-setting={field.name}
                  type="text"
                  inputMode={field.kind === 'url' ? 'url' : field.kind === 'number' ? 'decimal' : 'text'}
                  autocomplete="off"
                  autocapitalize={field.kind === 'text' ? undefined : 'off'}
                  spellcheck={field.kind === 'text'}
                  aria-required={field.required ? 'true' : undefined}
                  value={field.text}
                  onChange={commit(field)}
                  onKeyDown={(event: KeyboardEvent) => {
                    if (event.key !== 'Enter' || event.isComposing) return;
                    // Enter commits the field: it does not submit a form around the builder.
                    event.preventDefault();
                    props.onCommit(field, (event.target as HTMLInputElement).value);
                  }}
                  {...described}
                />
              )}
              {field.error && (
                <p class="km-block-builder__field-error" id={`${id}-error`} role="alert">
                  {field.error}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
