import { beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { accessibleNode, clipboardEvent, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// The screenplay type in a browser (KM-20): the Enter and Tab flow, the capitals while typing and pasting, the input rules,
// the element picker and the shortcuts, the source view, the keyboard way out, and a narrow page.

type Editor = HTMLKmEditorElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

const screenplayEditor = async (value = '', attributes = ''): Promise<Editor> => {
  await mount(`<km-editor type="screenplay" label="Script" ${attributes}></km-editor><button type="button">After</button>`);
  const editor = document.querySelector('km-editor') as Editor;
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--screenplay')).toBe(true));
  if (value) editor.value = value;
  await nextFrame();
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

/** The blocks shown, `element: text`. */
const blocks = (editor: Element) =>
  Array.from(content(editor).children, block => `${block.className.replace(/.*km-screenplay__([\w-]+).*/, '$1')}: ${(block as HTMLElement).innerText.replace(/\n$/, '')}`);

const type = (keys: string) => userEvent.keyboard(keys);

const paste = (editor: Element, data: Record<string, string>) => {
  const clipboardData = new DataTransfer();
  Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  content(editor).dispatchEvent(clipboardEvent('paste', clipboardData));
};

/** What a copy or a cut puts in the clipboard. */
const copy = (editor: Element, event: 'copy' | 'cut' = 'copy') => {
  const clipboardData = new DataTransfer();
  content(editor).dispatchEvent(clipboardEvent(event, clipboardData));
  return clipboardData;
};

beforeAll(async () => {
  // The theme: the margins of the page.
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/dist/css/k-meleon.css';
  await new Promise((resolve, reject) => {
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
    document.head.appendChild(stylesheet);
  });
});

describe('the screenplay type in a browser', () => {
  it('writes a scene with Enter and Tab', async () => {
    const editor = await screenplayEditor();
    await type('int. house - day{Enter}June waits.{Enter}');
    await type('{Enter}june{Enter}(beat){Enter}');
    expect(blocks(editor)).toEqual(['scene-heading: INT. HOUSE - DAY', 'action: June waits.', 'character: JUNE', 'parenthetical: (beat)', 'dialogue: ']);
    await type('Well.{Enter}{Tab}{Tab}cut to:{Enter}');
    expect(blocks(editor).slice(4)).toEqual(['dialogue: Well.', 'transition: CUT TO:', 'scene-heading: ']);
    expect(editor.value).toBe('INT. HOUSE - DAY\n\nJune waits.\n\nJUNE\n(beat)\nWell.\n\nCUT TO:');
  });

  it('changes the element with Tab and Shift+Tab', async () => {
    const editor = await screenplayEditor();
    await type('x{Tab}');
    expect(blocks(editor)).toEqual(['character: X']);
    await type('{Tab}');
    expect(blocks(editor)).toEqual(['transition: X']);
    await type('{Tab}');
    expect(blocks(editor)).toEqual(['action: X']);
    await type('{Shift>}{Tab}{/Shift}');
    expect(blocks(editor)).toEqual(['transition: X']);
    expect(document.activeElement).toBe(content(editor));
  });

  it('turns an empty action into a character on Enter, and any other empty block back into action', async () => {
    const editor = await screenplayEditor();
    await type('{Enter}');
    expect(blocks(editor)).toEqual(['character: ']);
    await type('{Enter}');
    expect(blocks(editor)).toEqual(['action: ']);
  });

  it('makes a parenthetical of an empty dialogue on (, a heading of INT. and a transition of TO:', async () => {
    const editor = await screenplayEditor();
    await type('{Enter}bob{Enter}(low){Enter}Hi (there).');
    expect(blocks(editor)).toEqual(['character: BOB', 'parenthetical: (low)', 'dialogue: Hi (there).']);
    await type('{Enter}ext. park{Enter}SMASH CUT TO:');
    expect(blocks(editor).slice(3)).toEqual(['scene-heading: EXT. PARK', 'transition: SMASH CUT TO:']);
  });

  it('keeps capitals in what is typed in the middle, pasted, and in a block turned into one of them; undo goes back', async () => {
    const editor = await screenplayEditor('plain words');
    await userEvent.keyboard('{Control>}3{/Control}');
    expect(blocks(editor)).toEqual(['character: PLAIN WORDS']);
    await type('{ArrowLeft>10/}');
    // The engine reads the caret the browser moved.
    await nextFrame();
    await type('x');
    expect(blocks(editor)).toEqual(['character: PXLAIN WORDS']);
    paste(editor, { 'text/plain': ' and straße ' });
    expect(blocks(editor)[0]).toContain('AND STRAẞE');
    expect(editor.value).toBe(editor.value.toUpperCase());
    await type('{Control>}z{/Control}{Control>}z{/Control}{Control>}z{/Control}');
    expect(blocks(editor)).toEqual(['action: plain words']);
  });

  it('capitalizes pasted text, a paste being writing, but keeps a forced cue', async () => {
    const editor = await screenplayEditor('@McCLANE\nHi.');
    paste(editor, { 'text/plain': 'x' });
    expect(blocks(editor)).toEqual(['character: McCLANE', 'dialogue: Hi.x']);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/plain': '@McCLANE\nHi.' });
    expect(blocks(editor)).toEqual(['character: McCLANE', 'dialogue: Hi.']);
  });

  it('keeps the case of a value set from code', async () => {
    const editor = await screenplayEditor('@McCLANE\nHi.');
    expect(blocks(editor)).toEqual(['character: McCLANE', 'dialogue: Hi.']);
    expect(editor.value).toBe('@McCLANE\nHi.');
  });

  it('pastes a Fountain scene into an empty editor with its elements', async () => {
    const editor = await screenplayEditor();
    const scene = 'INT. HOUSE\n\nBOB\nHi *you*.';
    paste(editor, { 'text/plain': scene, 'text/html': '<p>INT. HOUSE</p><p>BOB</p><p>Hi <em>you</em>.</p>' });
    expect(blocks(editor)).toEqual(['scene-heading: INT. HOUSE', 'character: BOB', 'dialogue: Hi you.']);
    expect(editor.value).toBe(scene);
    await type(' Bye.');
    expect(editor.value).toBe(`${scene} Bye.`);
  });

  it('breaks a line in action and dialogue with Shift+Enter', async () => {
    const editor = await screenplayEditor();
    await type('one{Shift>}{Enter}{/Shift}two');
    expect(editor.value).toBe('one\ntwo');
    expect(content(editor).children.length).toBe(1);
  });

  it('shows the current element in the picker, and changes it from there and with the shortcuts', async () => {
    await mount('<km-toolbar for="s"></km-toolbar><km-editor id="s" type="screenplay" label="Script"></km-editor>');
    const editor = document.querySelector('km-editor') as Editor;
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--screenplay')).toBe(true));
    const toolbar = document.querySelector('km-toolbar') as HTMLElement;
    await editor.setFocus({ at: 'end' });
    await type('words');
    const picker = await vi.waitFor(() => page.getByRole('button', { name: /Action/ }).element() as HTMLElement);
    await userEvent.click(picker);
    // The menu is rendered a frame after the press.
    await vi.waitFor(() => expect(toolbar.querySelector('[role="menuitemradio"]')).not.toBeNull());
    const items = Array.from(toolbar.querySelectorAll('[role="menuitemradio"]'));
    const names = items.map(item => item.textContent?.replace(/Ctrl\+\d/, '').trim());
    expect(names.slice(0, 14)).toEqual([
      'Scene heading',
      'Action',
      'Character',
      'Parenthetical',
      'Dialogue',
      'Transition',
      'Lyrics',
      'Centered',
      'Section',
      'Subsection',
      'Sub-subsection',
      'Synopsis',
      'Note',
      'Omitted',
    ]);
    expect(items.map(item => item.getAttribute('aria-checked')).slice(0, 3)).toEqual(['false', 'true', 'false']);
    await userEvent.click(items[4] as HTMLElement);
    await vi.waitFor(() => expect(blocks(editor)).toEqual(['dialogue: words']));
    await editor.setFocus({ at: 'end' });
    for (const [key, element] of [
      ['1', 'scene-heading: WORDS'],
      ['2', 'action: WORDS'],
      ['3', 'character: WORDS'],
      ['4', 'parenthetical: WORDS'],
      ['5', 'dialogue: WORDS'],
      ['6', 'transition: WORDS'],
    ]) {
      await type(`{Control>}${key}{/Control}`);
      expect(blocks(editor)).toEqual([element]);
    }
    await type('{Control>}a{/Control}{Control>}b{/Control}{Control>}i{/Control}{Control>}u{/Control}');
    expect(editor.value).toBe('> ***_WORDS_***');
    expect(content(editor).querySelector('strong')).not.toBeNull();
    expect(content(editor).querySelector('em')).not.toBeNull();
    expect(content(editor).querySelector('u')).not.toBeNull();
  });

  it('keeps a speech under its character on Enter with a selection (KM-20 review)', async () => {
    const editor = await screenplayEditor('JUNE\nHi.');
    // The last two letters of the cue, selected.
    await editor.setFocus({ at: 'start' });
    await type('{ArrowRight>2/}{Shift>}{ArrowRight>2/}{/Shift}');
    await nextFrame();
    await type('{Enter}');
    expect(blocks(editor)).toEqual(['character: JU', 'dialogue: ', 'dialogue: Hi.']);
    await type('Yes.');
    expect(editor.value).toBe('JU\nYes.\nHi.');
  });

  it('inserts a block of the same kind on Enter at the start of one (KM-20 review)', async () => {
    const editor = await screenplayEditor('JUNE\nHi.');
    await editor.setFocus({ at: 'start' });
    await type('{ArrowDown}{Home}');
    await nextFrame();
    await type('{Enter}');
    expect(blocks(editor)).toEqual(['character: JUNE', 'dialogue: ', 'dialogue: Hi.']);
    // The caret stays at the start of the text it was in; what is typed above stays dialogue.
    await type('{ArrowUp}Oh.');
    expect(editor.value).toBe('JUNE\nOh.\nHi.');
  });

  it('makes the elements of the outline, lyrics, page breaks and scene numbers as they are typed', async () => {
    const editor = await screenplayEditor();
    await type('## act one{Enter}= he leaves{Enter}===');
    await type('int. a #4a#{Enter}~la la{Enter}{Enter}done [[[[check]] /*cut*/');
    expect(editor.value).toBe('## act one\n\n= he leaves\n\n===\n\nINT. A #4A#\n\n~la la\n\ndone [[check]] /*cut*/');
    expect(content(editor).querySelector('.km-screenplay__inline-note')?.textContent).toBe('check');
    expect(content(editor).querySelector('.km-screenplay__inline-boneyard')?.textContent).toBe('cut');
  });

  it('keeps lyrics typed in a dialogue in the speech, and lyrics typed in action apart', async () => {
    const editor = await screenplayEditor();
    await type('{Enter}bob{Enter}~one{Enter}two');
    expect(editor.value).toBe('BOB\n~one\n~two');
    await type('{Enter}{Enter}~three');
    expect(editor.value).toBe('BOB\n~one\n~two\n\n~three');
    const [, , second, apart] = Array.from(content(editor).children, block => getComputedStyle(block).marginTop);
    expect(second).toBe('0px');
    expect(apart).not.toBe('0px');
    editor.value = 'BOB\nHi.';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    expect(await editor.exec('lyrics')).toBe(true);
    expect(editor.value).toBe('BOB\n~Hi.');
  });

  it('adds a page break, a dual dialogue mark and a scene number from their commands', async () => {
    const editor = await screenplayEditor('BOB\nHi.');
    expect(await editor.exec('page-break')).toBe(true);
    await type('after');
    expect(editor.value).toBe('BOB\nHi.\n\n===\n\nafter');
    editor.value = 'ALICE\nHi.';
    await nextFrame();
    await editor.setFocus({ at: 'start' });
    expect(await editor.exec('dual-dialogue')).toBe(true);
    expect(editor.value).toBe('ALICE ^\nHi.');
    editor.value = 'INT. A';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    expect(await editor.exec('scene-number', { number: '12 b' })).toBe(true);
    expect(editor.value).toBe('INT. A #12B#');
  });

  it('round trips through the source view', async () => {
    const editor = await screenplayEditor('INT. A\n\nBOB\nHi.');
    await editor.exec('toggle-source');
    await nextFrame();
    expect(content(editor).innerText.trimEnd()).toBe('INT. A\n\nBOB\nHi.');
    await editor.setFocus({ at: 'end' });
    await type('{Enter}{Enter}fade out.{Enter}{Enter}> the end');
    await editor.exec('toggle-source');
    await nextFrame();
    expect(blocks(editor)).toEqual(['scene-heading: INT. A', 'character: BOB', 'dialogue: Hi.', 'action: fade out.', 'transition: the end']);
    expect(editor.value).toBe('INT. A\n\nBOB\nHi.\n\nfade out.\n\n> the end');
  });

  it('leaves the editor with Escape, then Tab', async () => {
    const editor = await screenplayEditor();
    expect(content(editor).getAttribute('aria-description')).toBe('Press Escape, then Tab to leave the editor.');
    if (hasAccessibilityTree) expect((await accessibleNode('.km-editor__content'))?.description).toBe('Press Escape, then Tab to leave the editor.');
    await type('x{Escape}{Tab}');
    expect(document.activeElement?.textContent).toBe('After');
    expect(blocks(editor)).toEqual(['action: x']);
    await editor.setFocus({ at: 'end' });
    // Another key after Escape: Tab is the editor's again.
    await type('{Escape}y{Tab}');
    expect(blocks(editor)).toEqual(['character: XY']);
    expect(document.activeElement).toBe(content(editor));
  });

  it('leaves Tab to the browser when read-only', async () => {
    const editor = await screenplayEditor('x', 'readonly');
    await type('{Tab}');
    expect(document.activeElement?.textContent).toBe('After');
    expect(editor.value).toBe('x');
  });

  it('lays out the elements with their margins, on a narrow page too, without horizontal scroll', async () => {
    const value = `INT. A VERY LONG LOCATION NAME THAT WRAPS - DAY\n\n${'A long action line. '.repeat(8)}\n\nBOB\n(quietly)\n${'Words '.repeat(20)}\n\nCUT TO:`;
    const editor = await screenplayEditor(value);
    const layout = () => {
      const page = content(editor).getBoundingClientRect();
      return Array.from(content(editor).children, block => {
        const box = block.getBoundingClientRect();
        return [Math.round(((box.left - page.left) / page.width) * 60), Math.round((box.width / page.width) * 60)];
      });
    };
    const expected = [
      [0, 60],
      [0, 60],
      [22, 38],
      [16, 25],
      [10, 35],
      [0, 60],
    ];
    expect(layout()).toEqual(expected);
    expect(getComputedStyle(content(editor).lastElementChild as Element).textAlign).toBe('end');
    await page.viewport(320, 640);
    try {
      await nextFrame();
      expect(layout()).toEqual(expected);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
      expect(content(editor).scrollWidth).toBeLessThanOrEqual(content(editor).clientWidth);
    } finally {
      await page.viewport(1280, 800);
    }
  });

  /** An editor whose caret is in the empty block that follows the cue of JUNE. */
  const afterCue = async (element: 'dialogue' | 'parenthetical') => {
    const editor = await screenplayEditor();
    await type(`{Enter}june{Enter}${element === 'parenthetical' ? '{Tab}' : ''}`);
    await nextFrame();
    expect(blocks(editor)).toEqual(['character: JUNE', `${element}: `]);
    return editor;
  };

  it.each([
    ['.THE OCEAN', 'OCEAN'],
    ['.THE OCEAN #4#', 'OCEAN'],
    ['@McCLANE\nHi.', 'CLANE'],
    ['> Fade out.', 'out.'],
    ['!INT. not one', 'not one'],
    ['~La la', 'la'],
    ['# The act', 'act'],
    ['> THE END <', 'END'],
  ])('copies the text alone of a part of a block of %j', async (value, word) => {
    const editor = await screenplayEditor(value);
    await editor.setFocus({ at: 'start' });
    const text = (content(editor).firstElementChild as HTMLElement).textContent as string;
    const from = text.lastIndexOf(word);
    await type(`${from ? `{ArrowRight>${from}/}` : ''}{Shift>}{ArrowRight>${word.length}/}{/Shift}`);
    await nextFrame();
    expect(copy(editor).getData('text/plain')).toBe(word);
    expect(copy(editor, 'cut').getData('text/plain')).toBe(word);
  });

  it.each(['.THE HOUSE', 'EXT HOUSE', '@McCLANE', '> Fade out.', '.the ocean #4#', '~La *la*'])('copies the whole of %j as Fountain, and pastes it back', async value => {
    const editor = await screenplayEditor(value);
    await editor.setFocus({ at: 'start' });
    await type(`{Shift>}{End}{/Shift}`);
    await nextFrame();
    const copied = copy(editor, 'cut');
    expect(copied.getData('text/plain')).toBe(value);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/plain': copied.getData('text/plain'), 'text/html': copied.getData('text/html') });
    expect(editor.value).toBe(value);
  });

  it('copies the lines of a dialogue with their emphasis and notes', async () => {
    const said = 'Line one\nLine two [[secret]] and *it*\nLine three';
    const editor = await screenplayEditor(`BOB\n${said}`);
    await editor.setFocus({ at: 'end' });
    const range = document.createRange();
    range.selectNodeContents(content(editor).children[1]);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    await nextFrame();
    const copied = copy(editor).getData('text/plain');
    expect(copied).toBe(said);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    await type('{Enter}bob{Enter}');
    paste(editor, { 'text/plain': copied });
    expect(editor.value).toBe(`BOB\n${said}`);
  });

  it('pastes HTML without plain text into an empty dialogue under its cue', async () => {
    const editor = await afterCue('dialogue');
    paste(editor, { 'text/html': '<p>One</p><p>Two</p>' });
    expect(blocks(editor)).toEqual(['character: JUNE', 'dialogue: One', 'dialogue: Two']);
    expect(editor.value).toBe('JUNE\nOne\nTwo');
  });

  it('keeps the case of the forced elements of a pasted scene, and capitalizes plain text', async () => {
    const scene = '.the ocean\n\n@McCLANE\nHi.\n\n> Fade out.';
    const editor = await screenplayEditor();
    paste(editor, { 'text/plain': scene });
    expect(editor.value).toBe(scene);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/plain': 'int. house\n\nbob\nHi.' });
    expect(editor.value).toBe('INT. HOUSE\n\nbob\nHi.');
  });

  it('copies Fountain over several blocks', async () => {
    const editor = await screenplayEditor('.THE OCEAN\n\n@McCLANE\nHi.');
    await type('{Control>}a{/Control}');
    await nextFrame();
    expect(copy(editor).getData('text/plain')).toBe('.THE OCEAN\n\n@McCLANE\nHi.');
  });

  it.each([
    ['Hello there.', 'Hello there.'],
    ['Hello *you*.\n', 'Hello you.'],
    ['INT. HOUSE', 'INT. HOUSE'],
    ['CUT TO:', 'CUT TO:'],
    ['> Fade out.', '> Fade out.'],
    ['[[softly]]', 'softly'],
  ])('pastes the line %j into an empty dialogue as its text', async (text, shown) => {
    const editor = await afterCue('dialogue');
    paste(editor, { 'text/plain': text });
    expect(blocks(editor)).toEqual(['character: JUNE', `dialogue: ${shown}`]);
  });

  it.each([
    ['Line one.\n\nLine two.', ['dialogue: Line one.', 'dialogue: Line two.']],
    ['(beat)\n\nWell.', ['parenthetical: (beat)', 'dialogue: Well.']],
    ['Well.\n(beat)\nYes.', ['dialogue: Well.', 'parenthetical: (beat)', 'dialogue: Yes.']],
    ['Sure.\n\nBOB\nWhat?\n\nHe goes.', ['dialogue: Sure.', 'character: BOB', 'dialogue: What?', 'action: He goes.']],
    ['BOB\nHi.', ['character: BOB', 'dialogue: Hi.']],
  ])('pastes %j into an empty dialogue under its cue', async (text, expected) => {
    const editor = await afterCue('dialogue');
    paste(editor, { 'text/plain': text });
    expect(blocks(editor)).toEqual(['character: JUNE', ...expected]);
  });

  it('pastes into an empty parenthetical and an empty character cue', async () => {
    const editor = await afterCue('parenthetical');
    paste(editor, { 'text/plain': '(low)' });
    expect(blocks(editor)).toEqual(['character: JUNE', 'parenthetical: (low)']);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    await type('{Enter}');
    paste(editor, { 'text/plain': '@McCLANE' });
    expect(blocks(editor)).toEqual(['character: McCLANE']);
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    await type('{Enter}');
    paste(editor, { 'text/plain': 'bob\nHi.' });
    expect(editor.value).toBe('BOB\nHi.');
  });

  it('pastes what was copied in the editor, with its HTML, under a cue', async () => {
    const editor = await screenplayEditor('BOB\n(beat)\nWell.');
    await editor.setFocus({ at: 'start' });
    await type('{ArrowDown}{Home}{Shift>}{ArrowDown}{End}{/Shift}');
    await nextFrame();
    const data = copy(editor);
    expect(data.getData('text/html')).toContain('data-pm-slice');
    editor.value = '';
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    await type('{Enter}june{Enter}');
    paste(editor, { 'text/plain': data.getData('text/plain'), 'text/html': data.getData('text/html') });
    expect(editor.value).toBe('JUNE\n(beat)\nWell.');
  });
});
