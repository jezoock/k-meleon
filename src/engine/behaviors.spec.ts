import { describe, expect, it } from 'vitest';
import type { KmDocument, TextType } from '../core';
import { textTypeIssues } from '../core/validate';
import { screenplay } from '../types/screenplay';
import { toCapitals, usesTab } from './behaviors';
import { EditorEngine } from './editor';

/** An engine of the screenplay type, without a view. */
const create = (value?: string) => new EditorEngine({ textType: screenplay, value });

const texts = (document: KmDocument) =>
  (document.content as { type: string; content?: { text?: string }[] }[]).map(block => `${block.type}: ${(block.content ?? []).map(node => node.text ?? '⏎').join('')}`);

describe('capitals', () => {
  it('keeps the length of a text, character by character', () => {
    expect(toCapitals('straße élan ﬁn ǅ 𝒶 a')).toBe('STRAẞE ÉLAN ﬁN Ǆ 𝒶 A');
    expect(toCapitals('straße élan ﬁn').length).toBe('straße élan ﬁn'.length);
  });

  it('puts in capitals a block turned into a character, not what code inserts into it', () => {
    const engine = create('words');
    engine.exec('character');
    expect(texts(engine.getDocument())).toEqual(['character: WORDS']);
    engine.apply([{ op: 'insertText', text: 'more ' }]);
    expect(engine.getValue()).toBe('@more WORDS');
    expect(engine.undo()).toBe(true);
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toBe('words');
    engine.redo();
    expect(texts(engine.getDocument())).toEqual(['character: WORDS']);
  });

  it('leaves the case of other blocks, of a value set from code and of its undo step', () => {
    const engine = create('@McCLANE\nHi.');
    expect(engine.getValue()).toBe('@McCLANE\nHi.');
    engine.setValue('@McGee\nYo.', { addToHistory: true });
    expect(engine.getValue()).toBe('@McGee\nYo.');
    engine.undo();
    expect(engine.getValue()).toBe('@McCLANE\nHi.');
    engine.redo();
    expect(engine.getValue()).toBe('@McGee\nYo.');
  });

  it('keeps the case of a block that code turns into a character, and of a value', () => {
    const engine = create('words');
    engine.apply([{ op: 'setBlock', block: 'character' }]);
    expect(engine.getValue()).toBe('@words');
    engine.apply([{ op: 'replace', content: [{ type: 'text', text: ' McGee' }] }]);
    expect(engine.getValue()).toContain('McGee');
    expect(create('@McCLANE\nHi.').getValue()).toBe('@McCLANE\nHi.');
  });

  it('keeps the marks', () => {
    const engine = create('*some* words');
    engine.exec('transition');
    expect(engine.getValue()).toBe('> *SOME* WORDS');
  });
});

describe('the screenplay commands', () => {
  it('can always run for an element, so that its key is taken; the current one is active', () => {
    const engine = create('x');
    expect(engine.canExec('action')).toBe(true);
    expect(engine.exec('action')).toBe(true);
    expect(engine.commandStates(['action', 'dialogue'])).toMatchObject({ action: { active: true }, dialogue: { active: false } });
  });

  it('breaks a line in action and dialogue only', () => {
    const engine = create('BOB\nHi.');
    // The caret in the dialogue.
    engine.apply([{ op: 'select', anchor: 7 }]);
    expect(engine.canExec('hard-break')).toBe(true);
    engine.exec('character');
    expect(engine.canExec('hard-break')).toBe(false);
  });
});

describe('Tab', () => {
  it('is a key of a type whose blocks change with it', () => {
    expect(usesTab(screenplay.behaviors.blockFlow)).toBe(true);
    expect(usesTab({ action: { enter: 'action' } })).toBe(false);
    expect(create().usesTab).toBe(true);
  });
});

describe('the definition of the behaviours', () => {
  const issues = (changes: Partial<TextType>) => textTypeIssues({ ...screenplay, ...changes }).map(issue => `${issue.path}: ${issue.message}`);

  it('reports a key a block flow does not have, and a block the schema does not', () => {
    const found = issues({ behaviors: { blockFlow: { action: { tabb: 'action', tab: 'nothing' } as never } } });
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('behaviors.blockFlow.action.tabb');
    expect(found[1]).toContain('behaviors.blockFlow.action.tab');
  });

  it('reports a wrong keep or atEnd of an input rule', () => {
    const found = issues({
      inputRules: [
        { match: '^x', setBlock: 'action', keep: 'yes' as never },
        { match: '^y', text: 'z', keep: true } as never,
        { match: '^w', setBlock: 'action', atEnd: 1 as never },
      ],
    });
    expect(found.map(issue => issue.split(':')[0])).toEqual(['inputRules[0].keep', 'inputRules[1].keep', 'inputRules[2].atEnd']);
  });
});
