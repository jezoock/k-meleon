// V4 autocompletion as an `EditorPlugin`, to show that the plugin contract is enough for it (KM-40 runs it in a browser test):
// watch the text before the caret, query a provider, show a list next to the caret in the overlay layer, take the arrows,
// Enter and Escape while it is open, insert an entity. KM-41 and KM-42 write the real one (debouncing, an ARIA combobox,
// placement on phones). Test-only.

import type { AutocompleteTrigger, Dispose, EditorPlugin, PluginContext, Suggestion } from '../../../src/core';

export const mentionAutocomplete = ({ trigger, provider, kind = 'user' }: AutocompleteTrigger): EditorPlugin => ({
  name: 'mention-autocomplete',
  setup(context: PluginContext): Dispose {
    const pattern = new RegExp(`(?:^|\\s)(${trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\S*))$`);
    const list = document.createElement('ul');
    list.className = 'mention-list';
    list.hidden = true;
    let match: { from: number; query: string } | undefined;
    let suggestions: readonly Suggestion[] = [];
    let active = 0;
    let controller: AbortController | undefined;

    const draw = () => {
      list.replaceChildren(
        ...suggestions.map((suggestion, index) => {
          const item = document.createElement('li');
          item.textContent = suggestion.label;
          if (index === active) item.setAttribute('aria-selected', 'true');
          return item;
        }),
      );
      list.hidden = !match || suggestions.length === 0;
    };
    const close = () => {
      match = undefined;
      suggestions = [];
      controller?.abort();
      draw();
      context.setDecorations([]);
    };
    const choose = (suggestion: Suggestion) => {
      if (!match) return;
      const node = { type: 'entity', attrs: { kind, id: suggestion.id, label: `${trigger}${suggestion.label}` } };
      const { from } = match;
      close();
      context.apply([{ op: 'replace', from, to: context.selection.head, content: [node, { type: 'text', text: ' ' }] }]);
    };

    const disposers = [
      context.mount(list),
      context.onUpdate(async () => {
        const found = context.selection.empty ? pattern.exec(context.textBefore(100)) : null;
        if (!found) return close();
        const from = context.selection.head - found[1].length;
        match = { from, query: found[2] };
        context.setDecorations([{ kind: 'inline', from, to: context.selection.head, class: 'km-autocomplete-query' }]);
        controller?.abort();
        const own = (controller = new AbortController());
        const results = await provider.search(match.query, { signal: own.signal, limit: 8 });
        // A newer query, or the list closed meanwhile.
        if (own.signal.aborted) return;
        suggestions = results;
        active = 0;
        const { left, bottom } = context.coordsAt(from);
        Object.assign(list.style, { left: `${left}px`, top: `${bottom}px` });
        draw();
      }),
      context.onKey('ArrowDown', () => (match && suggestions.length ? ((active = (active + 1) % suggestions.length), draw(), true) : false)),
      context.onKey('ArrowUp', () => (match && suggestions.length ? ((active = (active + suggestions.length - 1) % suggestions.length), draw(), true) : false)),
      context.onKey('Enter', () => (match && suggestions[active] ? (choose(suggestions[active]), true) : false)),
      context.onKey('Escape', () => (match ? (close(), true) : false)),
    ];
    return () => {
      controller?.abort();
      disposers.forEach(dispose => dispose());
    };
  },
});
