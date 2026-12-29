// The text type picker of the landing page: it sets the `type` of the hero <km-editor>, then a sample of that type as its
// `value`. Markdown's sample is the value the page starts with.
(() => {
  const editor = document.getElementById('hero-editor');
  const picker = document.getElementById('hero-type');

  const samples = {
    plain: `Plain text, one paragraph per line.
**Stars** and # signs are kept as typed: nothing is read as markup.`,
    markdown: editor.getAttribute('value'),
    html: `<h2>Basic HTML</h2>
<p><strong>Bold</strong>, <em>italic</em>, <u>underline</u> and <a href="https://github.com/jezoock/k-meleon">links</a>.</p>
<ul>
<li><p><input type="checkbox" checked disabled> A task done</p></li>
<li><p><input type="checkbox" disabled> A task to do</p></li>
</ul>`,
    rtf: String.raw`{\rtf1\ansi\deff0
{\stylesheet{\s0 Normal;}{\s1\outlinelevel0\b\fs36 heading 1;}}
\pard\plain\s1\outlinelevel0\b\fs36 Rich Text Format\par
\pard\plain The value is RTF, as word processors write it: {\b bold}, {\i italic}, {\ul underline} and {\field{\*\fldinst{HYPERLINK "https://github.com/jezoock/k-meleon"}}{\fldrslt{links}}}.\par
}`,
    screenplay: `INT. COFFEE SHOP - DAY

The espresso machine hisses. JUNE checks her watch.

JUNE
(to herself)
Five more minutes.

MARCUS (O.S.)
You said that an hour ago.

CUT TO:`,
  };

  picker.addEventListener('change', () => {
    editor.type = picker.value;
    editor.value = samples[picker.value];
  });
})();
