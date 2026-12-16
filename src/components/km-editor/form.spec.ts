import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VALUE_MISSING_MESSAGE,
  getLabelIds,
  getLabelText,
  getLabels,
  getValidationMessage,
  getValidity,
  getValueMissingMessage,
  getWillValidate,
  resolveLabels,
  setCustomState,
  setFormValue,
  setValueMissing,
} from './form';

/** Internals that record what the component gives them. */
const fakeInternals = () => {
  const calls: unknown[][] = [];
  const states = new Set<string>();
  return {
    calls,
    states,
    internals: {
      setFormValue: (...args: unknown[]) => calls.push(['setFormValue', ...args]),
      setValidity: (...args: unknown[]) => calls.push(['setValidity', ...args]),
      states,
      labels: [],
      validity: { valid: true },
      validationMessage: 'message',
      willValidate: true,
    } as unknown as ElementInternals,
  };
};

describe('form helpers', () => {
  it('give the English message of a required field without a browser to ask', () => {
    expect(getValueMissingMessage()).toBeTruthy();
    expect(DEFAULT_VALUE_MISSING_MESSAGE).toBe('Please fill out this field.');
  });

  it('read the texts: an object, a JSON string, the defaults for what is missing or is not a text', () => {
    expect(resolveLabels(undefined)).toEqual({ valueMissing: '' });
    expect(resolveLabels({ valueMissing: 'Write.' })).toEqual({ valueMissing: 'Write.' });
    expect(resolveLabels('{"valueMissing": "Écrivez."}')).toEqual({ valueMissing: 'Écrivez.' });
    expect(resolveLabels('')).toEqual({ valueMissing: '' });
    expect(resolveLabels({ valueMissing: 3 } as unknown as string)).toEqual({ valueMissing: '' });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The label keys of the text types are kept, for the toolbar; what is not a text is not.
    expect(resolveLabels({ valueMissing: 'Write.', toolbar: 'Barre', bold: 'Gras', italic: 2 } as unknown as string)).toEqual({
      valueMissing: 'Write.',
      toolbar: 'Barre',
      bold: 'Gras',
    });
    expect(resolveLabels('{not json')).toEqual({ valueMissing: '' });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('do nothing without form internals (no ElementInternals, or the simulated DOM)', () => {
    const host = document.createElement('div');
    expect(() => {
      setFormValue(undefined, 'a');
      setFormValue({} as ElementInternals, 'a');
      setValueMissing(undefined, host, true, 'message');
      setCustomState({} as ElementInternals, 'user-invalid', true);
    }).not.toThrow();
    expect(getValidity(undefined)).toBeUndefined();
    expect(getValidationMessage({} as ElementInternals)).toBe('');
    expect(getWillValidate(undefined)).toBe(false);
    expect(getLabels(undefined)).toEqual([]);
  });

  it('give the form value, its state, the validity and its anchor to the internals', () => {
    const { internals, calls } = fakeInternals();
    const host = document.createElement('div');
    const anchor = document.createElement('span');
    host.appendChild(anchor);

    setFormValue(internals, 'a\nb');
    setFormValue(internals, null, 'a\nb');
    setValueMissing(internals, host, true, 'Fill', anchor);
    setValueMissing(internals, host, true, 'Fill', document.createElement('span'));
    setValueMissing(internals, host, false, 'Fill', anchor);

    expect(calls).toEqual([
      ['setFormValue', 'a\nb', 'a\nb'],
      ['setFormValue', null, 'a\nb'],
      ['setValidity', { valueMissing: true }, 'Fill', anchor],
      // An anchor outside the host is not given: the browser would throw.
      ['setValidity', { valueMissing: true }, 'Fill', undefined],
      ['setValidity', {}],
    ]);
  });

  it('add and remove a custom state', () => {
    const { internals, states } = fakeInternals();
    setCustomState(internals, 'user-invalid', true);
    expect(states.has('user-invalid')).toBe(true);
    setCustomState(internals, 'user-invalid', false);
    expect(states.has('user-invalid')).toBe(false);
  });

  it('read the text of a label without the labelled element, and give the labels ids', () => {
    const label = document.createElement('label');
    label.innerHTML = '  Comment <km-editor>Some   content</km-editor> (optional) ';
    expect(getLabelText(label, label.querySelector('km-editor') as Node)).toBe('Comment (optional)');

    const first = document.createElement('label');
    const second = document.createElement('label');
    second.id = 'own';
    expect(getLabelIds([first, second], 'km-editor-1')).toBe('km-editor-1-label-1 own');
    expect(first.id).toBe('km-editor-1-label-1');
    expect(getLabelIds([], 'km-editor-1')).toBeUndefined();
  });
});
