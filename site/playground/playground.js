// The playground: one <km-editor> whose state follows the controls, its value and its events. Nothing here is specific to
// k-meleon beyond its properties and events.

const SAMPLE = `# k-meleon

A text editor you embed in a page. **Plain text** comes first, and a _text type_ adds a syntax: this one is ~~HTML~~ Markdown.

- Type with the toolbar or with the keys
- Select text and press Ctrl or Cmd + K for a [link](https://github.com/jezoock/k-meleon)

> Everything you type shows in the value panel.

\`\`\`
const editor = document.querySelector('km-editor');
\`\`\`
`;

// The samples of the other built-in types and of the types of examples/text-types/.
const SAMPLES = {
  markdown: SAMPLE,
  html: `<h1>k-meleon</h1>
<p>A text editor you embed in a page: this is <strong>basic HTML</strong>, with <a href="https://github.com/jezoock/k-meleon">links</a>.</p>
<ul>
<li><p><input type="checkbox" checked disabled> Read it</p></li>
<li><p><input type="checkbox" disabled> Write it</p></li>
</ul>
<blockquote><p>Scripts, styles and event handlers are never kept.</p></blockquote>`,
  // RTF as word processors write it: a stylesheet with a heading style, a list table, a link field, and a picture that is not shown.
  rtf: String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0\froman Times New Roman;}}
{\stylesheet{\s0 Normal;}{\s1\outlinelevel0\b\fs36 heading 1;}}
{\*\listtable{\list{\listlevel\levelnfc23{\leveltext\'01\u8226 ?;}}\listid1}}
{\*\listoverridetable{\listoverride\listid1\ls1}}
\pard\plain\s1\outlinelevel0\b\fs36 k-meleon\par
\pard\plain A text editor you embed in a page: this is {\b RTF}, with {\i italic}, {\ul underline} and {\field{\*\fldinst{HYPERLINK "https://github.com/jezoock/k-meleon"}}{\fldrslt{links}}}.\par
{\pict\pngblip 89504e47}
\pard\plain\fi-360\li720\ls1\ilvl0{\listtext \u8226\'95\tab}Paste from a word processor\par
\pard\plain\fi-360\li720\ls1\ilvl0{\listtext \u8226\'95\tab}Copy it back, as RTF\par
}`,
  // A screenplay in Fountain: its elements, the title page, and what is shown but not printed (sections, synopses, notes,
  // omitted text).
  screenplay: `Title: The Last Espresso
Credit: written by
Author: A. Writer
Draft date: 1/1/2026

# Act one

= June has waited long enough.

INT. COFFEE SHOP - DAY #1#

The espresso machine **hisses**. JUNE, 30s, checks her _watch_. [[Or her phone?]]

JUNE
(to herself)
Five more minutes.

MARCUS (O.S.)
You said that *an hour* ago.

JUNE
You're late.

MARCUS ^
You're early.

> THE WAITING <

~One more cup, one more song

/* She orders a tea instead. */

CUT TO:

===

EXT. STREET - NIGHT`,
  bbcode: `[b]k-meleon[/b] reads [i]BBCode[/i] too, with [url=https://github.com/jezoock/k-meleon]links[/url].
[quote]
A quote.
[/quote]
[list]
[*] One
[*] Two
[/list]`,
  wiki: `== k-meleon ==

A '''wiki''' syntax with ''links'' to [[Main Page]] and [https://github.com/jezoock/k-meleon the code].

* One
** Nested
* Two

----`,
};

const editor = document.getElementById('editor');
const valuePanel = document.getElementById('value');
const log = document.getElementById('log');
const MAX_LOG = 40;

const show = value => {
  valuePanel.textContent = value;
};

const write = (name, detail) => {
  const item = document.createElement('li');
  const event = document.createElement('span');
  event.className = 'event';
  event.textContent = name;
  item.append(event, ` ${detail}`);
  log.prepend(item);
  while (log.children.length > MAX_LOG) log.lastElementChild.remove();
};

const preview = value => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);

editor.value = SAMPLE;
show(SAMPLE);

editor.addEventListener('kmInput', event => {
  show(event.detail.value);
  write('kmInput', preview(event.detail.value));
});
editor.addEventListener('kmChange', event => write('kmChange', preview(event.detail.value)));
editor.addEventListener('kmTypeChange', event => write('kmTypeChange', `${event.detail.previousType} -> ${event.detail.type}`));
editor.addEventListener('kmError', event => write('kmError', `${event.detail.code}: ${event.detail.type ?? ''}`));

const bind = (id, apply) => {
  const control = document.getElementById(id);
  control.addEventListener('change', () => apply(control));
  return control;
};

// Printing: offered for a type that lays out pages.
const printControls = document.getElementById('print-controls');
const offerPrint = async () => {
  printControls.hidden = !(await editor.printLayout());
};
document.getElementById('print').addEventListener('click', () => editor.print({ paper: document.getElementById('paper').value }));
editor.addEventListener('kmTypeChange', offerPrint);

bind('type', select => {
  // Whether the text is still a sample, as it was set.
  const pristine = Object.values(SAMPLES).includes(editor.value);
  editor.type = select.value;
  if (pristine && SAMPLES[select.value]) {
    editor.value = SAMPLES[select.value];
    show(editor.value);
  }
});
bind('readonly', checkbox => {
  editor.readonly = checkbox.checked;
});
bind('disabled', checkbox => {
  editor.disabled = checkbox.checked;
});

// Dark mode: the same switch as the button of the header (a class on <html>: .km-theme-dark).
const dark = bind('dark', checkbox => window.kmSiteTheme.set(checkbox.checked));
const syncDark = () => {
  dark.checked = window.kmSiteTheme.isDark();
};
document.addEventListener('kmsitetheme', syncDark);
syncDark();

// The form: the editor is form-associated, so its form has its value under `name`.
const form = document.getElementById('form');
const submitted = document.getElementById('submitted');
form.addEventListener('submit', event => {
  event.preventDefault();
  submitted.textContent = JSON.stringify(Object.fromEntries(new FormData(form)), null, 2);
});
form.addEventListener('reset', () => {
  submitted.textContent = 'Nothing submitted yet.';
});
