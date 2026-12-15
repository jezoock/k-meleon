// A sketch of V4 autocompletion as an `EditorPlugin`, to show that the plugin contract is enough for it: watch the text
// before the caret, query a provider, show a list next to the caret, take the arrow keys while it is open, insert an
// entity. KM-40 and KM-41 write the real one (debouncing, ARIA combobox, mobile placement). Test-only.

import type { AutocompleteTrigger, Dispose, EditorPlugin, PluginContext, Suggestion } from '../../../src/core';

export const mentionAutocomplete = ({ trigger, provider, kind = 'user' }: AutocompleteTrigger): EditorPlugin => ({
  name: 'mention-autocomplete',
  setup(context: PluginContext): Dispose {
    const pattern = new RegExp(`(?:^|\\s)(${trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\S*))$`);
    const list = document.createElement('ul');
    let match: { from: number; query: string } | undefined;
    let suggestions: readonly Suggestion[] = [];
    let controller: AbortController | undefined;

    const close = () => {
      match = undefined;
      list.hidden = true;
      context.setDecorations([]);
    };
    const choose = (suggestion: Suggestion) => {
      if (!match) return;
      const node = { type: 'entity', attrs: { kind, id: suggestion.id, label: `${trigger}${suggestion.label}` } };
      context.apply([{ op: 'replace', from: match.from, to: context.selection.head, content: [node, { type: 'text', text: ' ' }] }]);
      close();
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
        controller = new AbortController();
        suggestions = await provider.search(match.query, { signal: controller.signal, limit: 8 });
        const { left, bottom } = context.coordsAt(from);
        Object.assign(list.style, { left: `${left}px`, top: `${bottom}px` });
        list.hidden = suggestions.length === 0;
      }),
      context.onKey('Enter', () => (match && suggestions[0] ? (choose(suggestions[0]), true) : false)),
      context.onKey('Escape', () => (match ? (close(), true) : false)),
    ];
    return () => disposers.forEach(dispose => dispose());
  },
});
