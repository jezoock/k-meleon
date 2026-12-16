import { CUSTOM_ELEMENTS_SCHEMA, Component, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import type { ValueChangeDetail } from 'k-meleon';
import { KmEditorValueAccessor } from './km-editor-value-accessor';

@Component({
  selector: 'app-root',
  imports: [ReactiveFormsModule, KmEditorValueAccessor],
  // The km- tags are custom elements, not Angular components: the schema lets the template use them, with their
  // properties (`[value]`) and their events (`(kmInput)`).
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <h1>k-meleon in Angular</h1>

    <p>
      <button id="theme-toggle" type="button" [attr.aria-pressed]="dark()" (click)="toggleDark()">Dark mode</button>
    </p>

    <form id="form" (submit)="onSubmit($event)">
      <label for="message">Message</label>
      <km-toolbar for="message"></km-toolbar>
      <!-- [value] sets the property, (kmInput) listens to the event: the case of the event name matters. -->
      <km-editor id="message" name="message" type="notes" required placeholder="Write here" [value]="text()" (kmInput)="onInput($event)"></km-editor>
      <div><button type="submit">Send</button></div>
    </form>

    <h2>Bound value (kmInput)</h2>
    <pre id="bound">{{ text() }}</pre>

    <h2>Submitted value</h2>
    <pre id="submitted">{{ submitted() }}</pre>

    <h2>Reactive forms (ControlValueAccessor)</h2>
    <!-- The same editor in a FormControl, through the directive of km-editor-value-accessor.ts. -->
    <km-editor id="reactive" type="notes" label="Reactive form field" [formControl]="control"></km-editor>
    <pre id="reactive-value">{{ control.value }}</pre>
  `,
})
export class App {
  // The state of the page: the value of the editor.
  protected readonly text = signal('Hello from Angular');
  protected readonly submitted = signal('');
  protected readonly dark = signal(false);
  protected readonly control = new FormControl('Hello from a FormControl', { nonNullable: true });

  protected onInput(event: Event): void {
    this.text.set((event as CustomEvent<ValueChangeDetail>).detail.value);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    // The editor is form-associated: its form data has its value under `name`.
    this.submitted.set(String(new FormData(event.currentTarget as HTMLFormElement).get('message')));
  }

  protected toggleDark(): void {
    this.dark.update(dark => !dark);
    // Dark mode: .km-theme-dark on an ancestor of the editor beats prefers-color-scheme.
    document.documentElement.classList.toggle('km-theme-dark', this.dark());
  }
}
