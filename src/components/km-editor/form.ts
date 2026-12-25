// Helpers of a form-associated component: its form value and validity, its custom state, its `<label>` elements and its
// texts. They follow those of dot-stash (components/utils/form-control.ts, labels.ts) for the same conventions: the same
// guards for a DOM without `ElementInternals` (the simulated DOM of the unit tests), the same names.

import type { EditorLabels } from '../../core';

/** The message of a browser in English, for an environment that has no message of its own (no constraint validation). */
export const DEFAULT_VALUE_MISSING_MESSAGE = 'Please fill out this field.';

/** The default texts of the editor, in English: the browser's own message for a required field is used before them. */
export const DEFAULT_LABELS = { valueMissing: '' } satisfies EditorLabels;

let valueMissingMessage: string | undefined;

/**
 * The message of a required field left empty: the browser's own, in its language, read from a native required `textarea`
 * in the same state (not attached to the document), else the English one. Read once.
 */
export const getValueMissingMessage = (): string => {
  if (valueMissingMessage === undefined) {
    let message = '';
    try {
      const textarea = document.createElement('textarea');
      textarea.required = true;
      message = textarea.validationMessage ?? '';
    } catch {
      // No DOM: the English message.
    }
    valueMissingMessage = message || DEFAULT_VALUE_MISSING_MESSAGE;
  }
  return valueMissingMessage;
};

/**
 * The texts of the editor: `labels` (an object or a JSON string) over the defaults; a text that is not a string is ignored.
 * The keys the editor does not know are label keys of the text types, for the toolbar: they are kept.
 */
export const resolveLabels = (labels: EditorLabels | string | undefined | null): EditorLabels => {
  let given: unknown = labels;
  if (typeof labels === 'string') {
    try {
      given = labels.trim() ? JSON.parse(labels) : {};
    } catch {
      console.error('[km-editor] labels is not valid JSON');
      given = {};
    }
  }
  const result: EditorLabels = { ...DEFAULT_LABELS };
  if (given && typeof given === 'object') {
    for (const [key, text] of Object.entries(given)) {
      if (typeof text === 'string') result[key] = text;
    }
  }
  return result;
};

/**
 * Whether the internals can take part in a form: an `ElementInternals` of the browser. The simulated DOM of the unit
 * tests gives an object without its methods (the `in` test does not read them, which would log an error there).
 */
export const isFormInternals = (internals: ElementInternals | undefined): internals is ElementInternals =>
  !!internals && typeof internals === 'object' && 'setFormValue' in internals;

/**
 * Sets the value the element submits with its form (`null`: none) and the state the browser gives back to
 * `formStateRestoreCallback()` (history navigation, autofill).
 */
export const setFormValue = (internals: ElementInternals | undefined, value: string | null, state: string | null = value): void => {
  if (isFormInternals(internals)) internals.setFormValue(value, state);
};

/**
 * Sets the validity: a required value left empty (`valueMissing`), with its message and the element the browser shows it
 * at and focuses (`anchor`, a descendant of the host), or valid.
 */
export const setValueMissing = (internals: ElementInternals | undefined, host: HTMLElement, isMissing: boolean, message: string, anchor?: HTMLElement | null): void => {
  if (!isFormInternals(internals)) return;
  if (isMissing) internals.setValidity({ valueMissing: true }, message, anchor && host.contains(anchor) ? anchor : undefined);
  else internals.setValidity({});
};

/** Sets the validity: invalid for a reason of the component's own (`customError`), with its message. */
export const setCustomError = (internals: ElementInternals | undefined, host: HTMLElement, message: string, anchor?: HTMLElement | null): void => {
  if (isFormInternals(internals)) internals.setValidity({ customError: true }, message, anchor && host.contains(anchor) ? anchor : undefined);
};

/** Adds or removes a custom state of the element (`:state(<name>)`), where the browser has them. */
export const setCustomState = (internals: ElementInternals | undefined, name: string, isOn: boolean): void => {
  const states = isFormInternals(internals) ? (internals.states as unknown as Set<string> | undefined) : undefined;
  if (!states) return;
  try {
    if (isOn) states.add(name);
    else states.delete(name);
  } catch {
    // A browser that only knows the former `--<name>` syntax: no custom state.
  }
};

export const getValidity = (internals: ElementInternals | undefined): ValidityState | undefined => (isFormInternals(internals) ? internals.validity : undefined);

export const getValidationMessage = (internals: ElementInternals | undefined): string => (isFormInternals(internals) ? internals.validationMessage : '');

export const getWillValidate = (internals: ElementInternals | undefined): boolean => (isFormInternals(internals) ? internals.willValidate : false);

/** Checks the validity: an invalid element gets an `invalid` event. `true` without form internals. */
export const checkValidity = (internals: ElementInternals | undefined): boolean => (isFormInternals(internals) ? internals.checkValidity() : true);

/** Checks the validity and shows the message of an invalid element (at its anchor, which takes the focus). `true` without form internals. */
export const reportValidity = (internals: ElementInternals | undefined): boolean => (isFormInternals(internals) ? internals.reportValidity() : true);

/** The `<label>` elements of the element (`<label for="<its id>">`, or a `<label>` around it), in the document order. */
export const getLabels = (internals: ElementInternals | undefined): HTMLLabelElement[] =>
  isFormInternals(internals) && internals.labels ? (Array.from(internals.labels) as HTMLLabelElement[]) : [];

/**
 * The text of a label without the text of the element it labels, for a `<label>` around the element: as an
 * `aria-labelledby`, it would also give the content of the element (its value) to its name.
 */
export const getLabelText = (label: Node, labelled: Node): string => {
  const texts: string[] = [];
  const read = (node: Node) => {
    if (node === labelled) return;
    if (node.nodeType === 3) texts.push(node.textContent ?? '');
    else Array.from(node.childNodes).forEach(read);
  };
  read(label);
  return texts.join('').replace(/\s+/g, ' ').trim();
};

/** The ids of the labels, for an `aria-labelledby` (`undefined` without labels): a label without an id gets one, `<prefix>-label-<n>`. */
export const getLabelIds = (labels: HTMLElement[], prefix: string): string | undefined => {
  const ids = labels.map((label, index) => {
    if (!label.id) label.id = `${prefix}-label-${index + 1}`;
    return label.id;
  });
  return ids.length ? ids.join(' ') : undefined;
};
