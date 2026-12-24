// The settings of a block, without the DOM: the fields its type gives (from its `AttrSpec`s), and what a field holds read back
// as a value of its attribute, checked by the rules of the model.

import { blockAttrProblem } from '../../core/blocks/attrs';
import type { BlockType } from '../../core/blocks';
import type { JsonValue } from '../../core/document';
import type { AttrSpec } from '../../core/schema';

/** How a field is drawn. */
export type SettingKind = 'text' | 'url' | 'number' | 'checkbox' | 'select' | 'json';

export interface SettingField {
  name: string;
  kind: SettingKind;
  spec: AttrSpec;
  /** The text of the control (of a `select`: the index of its choice; of a `checkbox`: not used). */
  text: string;
  checked: boolean;
  /** The choices of a `select`: the values of the enumeration. */
  choices?: readonly JsonValue[];
  required: boolean;
}

const kindOf = (spec: AttrSpec): SettingKind => {
  if (spec.values) return 'select';
  if (spec.type === 'boolean') return 'checkbox';
  if (spec.type === 'number') return 'number';
  if (spec.type === 'json') return 'json';
  return spec.format === 'url' ? 'url' : 'text';
};

const textOf = (kind: SettingKind, spec: AttrSpec, value: JsonValue | undefined): string => {
  if (kind === 'select') return String((spec.values as readonly JsonValue[]).findIndex(choice => JSON.stringify(choice) === JSON.stringify(value)));
  if (value === undefined || value === null) return '';
  return kind === 'json' ? JSON.stringify(value) : String(value);
};

/** The fields of the attributes of a block of a type, in the order of the type. */
export const settingFields = (type: BlockType | undefined, attrs: Readonly<Record<string, JsonValue>>): SettingField[] =>
  Object.entries(type?.attrs ?? {}).map(([name, spec]) => {
    const kind = kindOf(spec);
    return {
      name,
      kind,
      spec,
      text: textOf(kind, spec, attrs[name]),
      checked: attrs[name] === true,
      ...(spec.values ? { choices: spec.values } : {}),
      required: !Object.prototype.hasOwnProperty.call(spec, 'default'),
    };
  });

/** What a field said: a value of its attribute, or why it is none (a label key of the builder's errors). */
export type SettingResult = { ok: true; value: JsonValue } | { ok: false; error: 'required' | 'urlInvalid' | 'blockSettingInvalid' };

/**
 * The value of a field: the text of a control (the index of a choice for a `select`), or whether a box is checked. An empty
 * number or JSON field is the default of the attribute. What the model would refuse is refused here, the same way.
 */
export const readSetting = (spec: AttrSpec, input: string | boolean): SettingResult => {
  const kind = kindOf(spec);
  const hasDefault = Object.prototype.hasOwnProperty.call(spec, 'default');
  let value: JsonValue | undefined;
  if (kind === 'checkbox') value = input === true;
  else if (kind === 'select') value = (spec.values as readonly JsonValue[])[Number(input)];
  else {
    const text = String(input);
    if (kind === 'text' || kind === 'url') value = text;
    else if (!text.trim()) value = hasDefault ? spec.default : undefined;
    else if (kind === 'number') value = Number(text.trim().replace(',', '.'));
    else {
      try {
        value = JSON.parse(text) as JsonValue;
      } catch {
        return { ok: false, error: 'blockSettingInvalid' };
      }
    }
  }
  if (value === undefined || (value === '' && !hasDefault)) return { ok: false, error: 'required' };
  if (blockAttrProblem(spec, value)) return { ok: false, error: kind === 'url' ? 'urlInvalid' : 'blockSettingInvalid' };
  return { ok: true, value };
};
