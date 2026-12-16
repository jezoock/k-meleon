// The page script: the value, the form and the dark mode. Nothing here is specific to k-meleon beyond its events and `value`.

const editor = document.querySelector('km-editor');
const bound = document.getElementById('bound');
const submitted = document.getElementById('submitted');

// The state of the page: the value of the editor.
let text = editor.getAttribute('value') ?? '';
const show = () => (bound.textContent = text);
show();

// kmInput: each change by the user. Writing `value` back is safe: setting the value it already has does nothing.
editor.addEventListener('kmInput', event => {
  text = event.detail.value;
  show();
});
// kmChange: the focus left the editor with another value, as the native `change` of a field.
editor.addEventListener('kmChange', event => console.log('kmChange', event.detail.value));

// A change from code: the value property (no kmInput, a new undo history).
// editor.value = 'Another text';

document.getElementById('form').addEventListener('submit', event => {
  event.preventDefault();
  // The editor is form-associated: its form data has its value under `name`.
  submitted.textContent = new FormData(event.currentTarget).get('message');
});

const toggle = document.getElementById('theme-toggle');
toggle.addEventListener('click', () => {
  const dark = document.documentElement.classList.toggle('km-theme-dark');
  toggle.setAttribute('aria-pressed', String(dark));
});
