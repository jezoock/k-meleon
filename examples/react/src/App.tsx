import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

export function App() {
  // The state of the page: the value of the editor.
  const [text, setText] = useState('Hello from React');
  const [submitted, setSubmitted] = useState('');
  const [dark, setDark] = useState(false);

  // Dark mode: .km-theme-dark on an ancestor of the editor beats prefers-color-scheme.
  useEffect(() => {
    document.documentElement.classList.toggle('km-theme-dark', dark);
  }, [dark]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The editor is form-associated: its form data has its value under `name`.
    setSubmitted(String(new FormData(event.currentTarget).get('message')));
  };

  return (
    <>
      <h1>k-meleon in React 19</h1>

      <p>
        <button id="theme-toggle" type="button" aria-pressed={dark} onClick={() => setDark(!dark)}>
          Dark mode
        </button>
      </p>

      <form id="form" onSubmit={onSubmit}>
        <label htmlFor="message">Message</label>
        <km-toolbar for="message" />
        {/*
          React 19 sets `value` as a property (the element defines it) and `onkmInput` listens to the event `kmInput`:
          the case of the name matters (not `onKmInput`). No ref is needed. Writing the value of kmInput back is safe:
          setting the value the editor already has does nothing.
        */}
        <km-editor id="message" name="message" type="notes" required placeholder="Write here" value={text} onkmInput={event => setText(event.detail.value)} />
        <div>
          <button type="submit">Send</button>
        </div>
      </form>

      <h2>Bound value (kmInput)</h2>
      <pre id="bound">{text}</pre>

      <h2>Submitted value</h2>
      <pre id="submitted">{submitted}</pre>
    </>
  );
}
