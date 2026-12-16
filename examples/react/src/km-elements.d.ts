// Typed JSX for the elements of k-meleon, for React 19 (`React.JSX`). There are no generated wrappers: React 19 renders custom
// elements itself, so all this file does is tell TypeScript which props and events they have.
//
// How React 19 treats a custom element:
// - a prop that exists on the element once it is defined (`value`, `required`, `labels`…) is set as a property, anything
//   else as an attribute (`for`, `class` → `className`);
// - a prop named `on<EventName>` adds an event listener for `<EventName>`: the name is case-sensitive, so `onkmInput` listens
//   to `kmInput`. `onKmInput` would listen to `KmInput`, which nobody emits.
import type { Components, ValueChangeDetail } from 'k-meleon';
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type Props<T, Events = object> = Partial<T> & Events & Omit<DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>, keyof T | 'className'> & { class?: string };

/** `kmInput` and the other events of `<km-editor>`, as React props. */
interface KmEditorEvents {
  onkmInput?: (event: CustomEvent<ValueChangeDetail>) => void;
  onkmChange?: (event: CustomEvent<ValueChangeDetail>) => void;
  onkmFocus?: (event: CustomEvent<void>) => void;
  onkmBlur?: (event: CustomEvent<void>) => void;
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'km-editor': Props<Components.KmEditor, KmEditorEvents>;
      'km-toolbar': Props<Components.KmToolbar>;
    }
  }
}
