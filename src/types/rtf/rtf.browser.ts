import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { clipboardEvent, mount, nextFrame } from '../../../test/helpers/browser';
import { resolvesSafely } from '../../../test/helpers/html-safety';
import { RTF_ATTACKS, SECRET, rtfViolations } from '../../../test/helpers/rtf-safety';
import { FIXTURES, HIDDEN } from '../../../test/rtf/fixtures';

// The RTF type in a browser (KM-13): RTF pasted, copied and set as a value; what is hidden in it never appears in the editor,
// and nothing of it loads or runs.

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
/** The body of a value: the paragraphs, without the header and its tables. */
const body = (value: string) => value.slice(value.indexOf('\\pard'), -1);

const editorOf = async (value = ''): Promise<HTMLKmEditorElement> => {
  const editor = await mount<HTMLKmEditorElement>('<km-editor type="rtf"></km-editor>');
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--rtf')).toBe(true));
  await editor.setValue(value);
  return editor;
};

const paste = (editor: Element, data: Record<string, string>) => {
  const clipboardData = new DataTransfer();
  Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  content(editor).dispatchEvent(clipboardEvent('paste', clipboardData));
};

const copy = (editor: Element) => {
  const clipboardData = new DataTransfer();
  const event = clipboardEvent('copy', clipboardData);
  content(editor).dispatchEvent(event);
  return { data: clipboardData, types: Array.from(clipboardData.types).sort(), event };
};

/** What the rich view may never hold: elements that load or run, event handlers, styles, unsafe URLs. */
const forbidden = (editor: Element): string[] => {
  const root = content(editor);
  const problems = Array.from(root.querySelectorAll('script, style, iframe, object, embed, img, svg, math, form, input, link, meta, base, table'), element => element.localName);
  for (const element of Array.from(root.querySelectorAll('*'))) {
    for (const { name, value } of Array.from(element.attributes)) {
      if (name.startsWith('on') || ['style', 'srcdoc', 'src', 'srcset'].includes(name)) problems.push(`${element.localName}[${name}]`);
      if (name === 'href' && !resolvesSafely(value)) problems.push(`${element.localName}[href="${value}"]`);
    }
  }
  return problems;
};

describe('the RTF type in the editor', () => {
  it('shows the documents of word processors, and nothing they hide', async () => {
    const editor = await editorOf();
    for (const fixture of FIXTURES) {
      await editor.setValue(fixture.rtf);
      expect(forbidden(editor), fixture.name).toEqual([]);
      for (const word of HIDDEN) expect(content(editor).textContent, `${fixture.name}: ${word}`).not.toContain(word);
      expect(editor.value, fixture.name).toBe(fixture.rtf);
    }
  });

  it('shows nothing hidden of the attacks, set as a value or pasted as RTF, and writes nothing but what it allows', async () => {
    const editor = await editorOf();
    for (const { rtf: source, keeps = [], drops = [] } of RTF_ATTACKS) {
      await editor.setValue(source);
      for (const dropped of drops) expect(content(editor).textContent, source).not.toContain(dropped);
      expect(forbidden(editor), source).toEqual([]);

      await editor.setValue('');
      await editor.setFocus({ at: 'end' });
      paste(editor, { 'text/rtf': source, 'text/html': '<p>html</p>', 'text/plain': 'plain' });
      await nextFrame();
      expect(forbidden(editor), source).toEqual([]);
      // A paste of nothing leaves the value as it was set.
      if (editor.value) expect(rtfViolations(editor.value), source).toEqual([]);
      for (const kept of keeps) expect(content(editor).textContent, source).toContain(kept.trim());
      for (const dropped of drops) expect(editor.value, source).not.toContain(dropped);
      expect(content(editor).textContent, source).not.toContain('html');
    }
  }, 60_000);

  it('pastes RTF before HTML, HTML when there is no RTF, and text when there is neither', async () => {
    const editor = await editorOf();
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/rtf': '{\\rtf1 {\\b rich} text}', 'text/html': '<p><i>html</i></p>', 'text/plain': 'plain' });
    expect(body(editor.value)).toBe('\\pard\\plain {\\b rich} text\\par\n');

    await editor.setValue('');
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/html': '<h2>Title</h2><ul><li><b>one</b></li></ul><script>x</script><img src=x>', 'text/plain': 'plain' });
    expect(body(editor.value)).toBe(
      "\\pard\\plain\\s2\\outlinelevel1\\sb240\\sa120\\keepn\\b\\fs32 Title\\par\n\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}{\\b one}\\par\n",
    );

    await editor.setValue('');
    await editor.setFocus({ at: 'end' });
    paste(editor, { 'text/plain': '{\\rtf1 not read}' });
    expect(body(editor.value)).toBe('\\pard\\plain \\{\\\\rtf1 not read\\}\\par\n');
  });

  it('copies text as plain text, its rich view as HTML and its RTF as RTF', async () => {
    const editor = await editorOf(`{\\rtf1 {\\b bold} {\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt link}}{\\pict ${SECRET}}\\par\\ls1 item\\par}`);
    await editor.setFocus({ at: 'end' });
    await editor.exec('select-all');
    const { data, types, event } = copy(editor);
    expect(event.defaultPrevented).toBe(true);
    expect(types).toEqual(['text/html', 'text/plain', 'text/rtf']);
    expect(data.getData('text/plain')).toBe('bold link\nitem');
    const copied = new DOMParser().parseFromString(data.getData('text/html'), 'text/html').body;
    expect(copied.querySelector('strong')?.textContent).toBe('bold');
    expect(copied.querySelector('a')?.getAttribute('href')).toBe('https://e.invalid/');
    expect(copied.querySelector('li')?.textContent).toBe('item');
    const rtf = data.getData('text/rtf');
    expect(rtfViolations(rtf)).toEqual([]);
    expect(rtf).not.toContain(SECRET);
    expect(body(rtf)).toBe(
      '\\pard\\plain {\\b bold} {\\field{\\*\\fldinst{HYPERLINK "https://e.invalid/"}}{\\fldrslt{link}}}\\par\n' +
        "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}item\\par\n",
    );

    // What was copied pastes as itself into another RTF editor.
    const other = await editorOf();
    await other.setFocus({ at: 'end' });
    paste(other, { 'text/rtf': rtf, 'text/html': data.getData('text/html'), 'text/plain': data.getData('text/plain') });
    expect(other.value).toBe(rtf);
  });

  it('shows its RTF in the source view, as text', async () => {
    const editor = await editorOf('{\\rtf1 {\\b a}\\par}');
    await editor.setDocument(await editor.getDocument());
    editor.mode = 'source';
    await vi.waitFor(() => expect(editor.querySelector('.km-editor__source')).not.toBeNull());
    expect(editor.querySelector('.km-editor__source')?.textContent).toContain('\\pard\\plain {\\b a}\\par');
    expect(editor.querySelector('.km-editor__source strong, .km-editor__source b')).toBeNull();
    editor.mode = 'rich';
    await vi.waitFor(() => expect(editor.querySelector('.km-editor__source')).toBeNull());
    expect(content(editor).querySelector('strong')?.textContent).toBe('a');
  });

  it('underlines with Mod+U and strikes with its command', async () => {
    const editor = await editorOf('{\\rtf1 word\\par}');
    await editor.setFocus({ at: 'end' });
    await editor.exec('select-all');
    await userEvent.keyboard('{ControlOrMeta>}u{/ControlOrMeta}');
    await vi.waitFor(() => expect(body(editor.value)).toBe('\\pard\\plain {\\ul word}\\par\n'));
    await editor.exec('strike');
    expect(body(editor.value)).toBe('\\pard\\plain {\\ul {\\strike word}}\\par\n');
    expect(content(editor).querySelector('u s, s u')?.textContent).toBe('word');
  });
});
