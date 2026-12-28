import { describe, expect, it, vi } from 'vitest';
import { expectLinearTime } from '../../test/helpers/timing';
import type { AutocompleteTrigger, DataProvider, EditorUpdate, KmDocument, KmNode, PluginContext, Suggestion } from '../core';
import { screenplay } from '../types/screenplay';
import { readValue } from '../core/format';
import { characterName, characterNames, charactersOf } from './characters';

// The character names of a screenplay: what a cue names, the order, the names of the application, what a query is given, when
// the script is read again, and the cost of a long one.

const read = (fountain: string) => readValue(screenplay, fountain);

const SCRIPT = `INT. CAFE - DAY

JUNE
Hi.

MARC (V.O.)
Hello.

JUNE (CONT'D)
Again.

ZOÉ ^
Me too.

@McAVOY (on the radio)
Over.

june [[not this]]
`;

describe('characterName', () => {
  it('takes away the extensions, the dual mark, the forced mark and the spaces', () => {
    const cases: [string, string][] = [
      ['JUNE', 'JUNE'],
      ['  JUNE  CARTER ', 'JUNE CARTER'],
      ['MARC (V.O.)', 'MARC'],
      ['MARC (O.S.) (CONT’D)', 'MARC'],
      ["JUNE (CONT'D) ^", 'JUNE'],
      ['ZOÉ ^', 'ZOÉ'],
      ['@McAVOY', 'McAVOY'],
      ['@McAVOY (V.O.) ^', 'McAVOY'],
      ['BOB (on the (old) radio', 'BOB'],
      ['(V.O.)', ''],
      ['ANNE\nsecond line', 'ANNE'],
    ];
    for (const [cue, name] of cases) expect(characterName(cue), cue).toBe(name);
  });
});

describe('charactersOf', () => {
  it('counts the cues of a script by name, case and accents aside, under the name as first written', () => {
    expect([...charactersOf(read(SCRIPT)).values()]).toEqual([
      { name: 'JUNE', count: 2 },
      { name: 'MARC', count: 1 },
      { name: 'ZOÉ', count: 1 },
      { name: 'McAVOY', count: 1 },
    ]);
  });

  it('leaves notes and omitted text of a cue out, and empty cues', () => {
    const cue = (content: unknown[]): KmDocument => ({ type: 'doc', content: [{ type: 'character', content } as KmNode] });
    const marked = cue([
      { type: 'text', text: 'JUNE ' },
      { type: 'text', text: 'later', marks: [{ type: 'inlineNote' }] },
      { type: 'text', text: 'x', marks: [{ type: 'inlineBoneyard' }] },
    ]);
    expect([...charactersOf(marked).keys()]).toEqual(['june']);
    expect(charactersOf(cue([])).size).toBe(0);
    expect(charactersOf(cue([{ type: 'text', text: 'N'.repeat(200) }])).size).toBe(0);
  });

  it('keeps a bounded number of names, and counts on', () => {
    const content = Array.from({ length: 3000 }, (_, i) => ({ type: 'character', content: [{ type: 'text', text: `N${i % 1500}` }] }));
    const found = charactersOf({ type: 'doc', content });
    expect(found.size).toBe(1000);
    expect(found.get('n0')?.count).toBe(2);
  });

  it('takes linear time on a long script', () => {
    const scene = ['INT. ROOM - DAY', 'They talk.', 'JUNE', 'Hi.', 'MARC (V.O.)', 'Hello.', 'ANNE', '(low)', 'Yes.']
      .join('\n\n')
      .replace(/\n\n(Hi\.|Hello\.|\(low\)|Yes\.)/g, '\n$1');
    expectLinearTime(
      size => read(Array.from({ length: size }, () => scene).join('\n\n')),
      document => charactersOf(document),
      8000,
      'charactersOf',
    );
    // A feature film: about 120 pages, a few thousand blocks.
    const film = read(Array.from({ length: 500 }, () => scene).join('\n\n'));
    const start = performance.now();
    const found = charactersOf(film);
    console.log(`charactersOf, ${film.content.length} blocks: ${(performance.now() - start).toFixed(1)} ms`);
    expect(found.get('june')?.count).toBe(500);
  });
});

/** An editor of a script, as far as the provider reads it: the caret at the end of `cue`, unless `after` is given. */
const editorOf = (fountain: string) => {
  const listeners: ((update: EditorUpdate) => void)[] = [];
  const state = { document: read(fountain), cue: '', after: '', start: 100, block: 'character' };
  const getDocument = vi.fn(() => ({
    type: 'doc' as const,
    content: [...state.document.content, { type: state.block, content: [{ type: 'text', text: state.cue + state.after }] }],
  }));
  const context = {
    get selection() {
      return { head: state.start + state.cue.length, block: { type: state.block, attrs: {} } };
    },
    textBefore: () => state.cue,
    textBetween: () => `${state.after}\nnext block`,
    getDocument,
    onUpdate: (listener: (update: EditorUpdate) => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  } as unknown as PluginContext;
  const update = (change: Partial<EditorUpdate> = {}) => listeners.forEach(listener => listener({ docChanged: true, selectionChanged: true, origin: 'user', ...change }));
  return { context, state, getDocument, update };
};

const connect = (trigger: AutocompleteTrigger, context: PluginContext) => trigger.provider.connect!(context);
const ask = (provider: DataProvider, query: string, limit = 8) => (provider.search(query, { signal: new AbortController().signal, limit }) as Suggestion[]).map(item => item.label);

describe('characterNames', () => {
  const typed = (query: string, trigger = characterNames(), fountain = SCRIPT) => {
    const editor = editorOf(fountain);
    editor.state.cue = query;
    return ask(connect(trigger, editor.context), query);
  };

  it('is a block trigger of the character lines that inserts text', () => {
    expect(characterNames()).toMatchObject({ block: 'character', insert: 'text' });
  });

  it('gives the names of the script, the most frequent first, then the first to speak', () => {
    expect(typed('', characterNames())).toEqual(['JUNE', 'MARC', 'ZOÉ', 'McAVOY']);
    expect(typed('M', characterNames(), `${SCRIPT}\nMEG\nA.\n\nMEG\nB.\n`)).toEqual(['MEG', 'MARC', 'McAVOY']);
  });

  it('matches the start of a name or of a word, without case nor accents', () => {
    expect(typed('zo')).toEqual(['ZOÉ']);
    expect(typed('ZOE')).toEqual(['ZOÉ']);
    expect(typed('@mc')).toEqual(['McAVOY']);
    expect(typed('car', characterNames({ names: ['June Carter'] }), '')).toEqual(['JUNE CARTER']);
  });

  it('gives nothing once a name is written in full, or past it', () => {
    for (const query of ['JUNE', 'june', 'Zoé', 'McAVOY', 'JUNE (', 'JUNE (V.O.)', 'MA (', 'JUNE ^']) expect(typed(query), query).toEqual([]);
  });

  it('does not suggest the cue being written to itself, but keeps the name that speaks elsewhere', () => {
    expect(typed('J')).toEqual(['JUNE']);
    expect(typed('B', characterNames(), 'JUNE\nHi.\n')).toEqual([]);
    const editor = editorOf('JUNE\nHi.\n');
    // The caret in the middle of the only cue of a name, at the end of a part of it.
    editor.state.cue = 'BO';
    editor.state.after = ' (V.O.)';
    expect(ask(connect(characterNames(), editor.context), 'BO')).toEqual([]);
  });

  it('gives nothing with the caret inside a name', () => {
    const editor = editorOf(SCRIPT);
    editor.state.cue = 'JU';
    editor.state.after = 'NE';
    expect(ask(connect(characterNames(), editor.context), 'JU')).toEqual([]);
  });

  it('adds the names of the application in capitals, after those of the script, without doubles', () => {
    const trigger = characterNames({ names: ['june', 'Zoe', 'Jane Doe', 'jane doe', '  ', 'Jim (V.O.)'] });
    expect(typed('', trigger)).toEqual(['JUNE', 'MARC', 'ZOÉ', 'McAVOY', 'JANE DOE', 'JIM']);
    // Without an editor, those of the application only.
    expect(ask(trigger.provider, 'j')).toEqual(['JUNE', 'JANE DOE', 'JIM']);
    expect(() => characterNames({ names: 'June' as unknown as string[] })).toThrow(TypeError);
  });

  it('reads the script once for a cue, again after any other change', () => {
    const editor = editorOf(SCRIPT);
    const provider = connect(characterNames(), editor.context);
    const type = (cue: string, change: Partial<EditorUpdate> = {}) => {
      editor.state.cue = cue;
      editor.update(change);
      return ask(provider, cue);
    };
    expect(type('M')).toEqual(['MARC', 'McAVOY']);
    type('MA');
    type('M');
    type('Ma', { input: 'composition' });
    expect(editor.getDocument).toHaveBeenCalledTimes(1);
    // A caret that moved, without a change.
    type('M', { docChanged: false });
    expect(editor.getDocument).toHaveBeenCalledTimes(1);
    // A paste, undo, a change from code, another cue: read again.
    for (const change of [{ input: 'paste' }, { input: 'history' }, { origin: 'api' }] as Partial<EditorUpdate>[]) type('M', change);
    expect(editor.getDocument).toHaveBeenCalledTimes(4);
    editor.state.start = 500;
    type('M');
    expect(editor.getDocument).toHaveBeenCalledTimes(5);
    // Written elsewhere (an action line), then back.
    editor.state.block = 'action';
    editor.update();
    editor.state.block = 'character';
    type('M');
    expect(editor.getDocument).toHaveBeenCalledTimes(6);
  });

  it('shares nothing between two editors', () => {
    const trigger = characterNames();
    const first = editorOf('ANNE\nHi.\n');
    const second = editorOf('ARTHUR\nHi.\n');
    const providers = [connect(trigger, first.context), connect(trigger, second.context)];
    expect(providers.map(provider => ask(provider, 'A'))).toEqual([['ANNE'], ['ARTHUR']]);
  });
});
