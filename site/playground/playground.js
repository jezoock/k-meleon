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

// The samples of the types of examples/text-types/.
const SAMPLES = {
  markdown: SAMPLE,
  // Every element of a screenplay, as Fountain.
  screenplay: `INT. COFFEE SHOP - DAY

The espresso machine **hisses**. JUNE, 30s, checks her _watch_.

JUNE
(to herself)
Five more minutes.

MARCUS (O.S.)
You said that *an hour* ago.

CUT TO:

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
