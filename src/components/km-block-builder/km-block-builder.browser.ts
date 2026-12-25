import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { EditorErrorDetail, ValueChangeDetail } from '../../core';
import fr from '../../labels/fr';
import { accessibleNode, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';
import { contentOf, item, itemsOf, mountBuilder, p, registerFixtureBlockTypes, rootList, settle, texts } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';

beforeAll(registerFixtureBlockTypes);

const COLUMNS = `<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n<!-- km:separator /-->\n<!-- /km:column -->\n<!-- /km:columns -->`;

/** The entries a form submits. */
const entriesOf = (form: HTMLFormElement) => {
  const entries: [string, FormDataEntryValue][] = [];
  new FormData(form).forEach((value, name) => entries.push([name, value]));
  return entries;
};

/** Records the `detail.value` of an event of the builder (not of its editors), read when it is dispatched. */
const record = (builder: Builder, type: string) => {
  const values: string[] = [];
  builder.addEventListener(type, event => {
    if (event.target === builder) values.push((event as CustomEvent<ValueChangeDetail>).detail?.value);
  });
  return values;
};

describe('km-block-builder in a browser', () => {
  describe('rendering', () => {
    it('draws one km-editor per text block, of the text type of the block, with its value', async () => {
      const builder = await mountBuilder(`${p('Hello')}\n<!-- km:paragraph {"textType":"markdown"} -->\nSome **bold**\n<!-- /km:paragraph -->`);
      expect(builder.classList.contains('km-block-builder')).toBe(true);
      const editors = itemsOf(rootList(builder)).map(element => element.querySelector('km-editor') as HTMLKmEditorElement);
      expect(editors.map(editor => editor.type)).toEqual(['plain', 'markdown']);
      expect(editors.map(editor => editor.value)).toEqual(['Hello', 'Some **bold**']);
      expect(texts(builder)[0]).toBe('Hello');
      expect(contentOf(item(builder, 1))?.textContent).toContain('bold');
    });

    it('a value without delimiters is one paragraph holding all of it; an empty value has no block, and a "+" to add one', async () => {
      const builder = await mountBuilder('Just text\non two lines');
      expect(texts(builder)).toEqual(['Just text\non two lines'.replace('\n', '')]);
      expect((item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).value).toBe('Just text\non two lines');
      builder.value = '';
      await settle(builder);
      expect(itemsOf(rootList(builder))).toEqual([]);
      expect(builder.classList.contains('--empty')).toBe(true);
      expect(builder.querySelector(':scope > .km-block-builder__inserter .km-block-builder__insert')?.textContent).toBe('Add a block');
    });

    it('draws containers as nested lists, and leaves with the label of their type', async () => {
      const builder = await mountBuilder(COLUMNS);
      const columns = item(builder, 0);
      expect(columns.classList.contains('--container')).toBe(true);
      const columnList = columns.querySelector(':scope > .km-block-builder__body > .km-block-builder__children > ds-sortable') as HTMLElement;
      expect(columnList.getAttribute('aria-label')).toBe('Columns 1');
      const [left, right] = itemsOf(columnList);
      expect(itemsOf(left.querySelector('ds-sortable')).map(element => element.getAttribute('data-type'))).toEqual(['paragraph']);
      const separator = itemsOf(right.querySelector('ds-sortable'))[0];
      expect(separator.classList.contains('--leaf')).toBe(true);
      // The separator here is a type of the page (the fixtures'), not the base one: its label, no rule.
      expect(separator.querySelector('.km-block-builder__label')?.textContent).toBe('Separator');
      expect(separator.querySelector('hr')).toBeNull();
      expect(right.querySelector('ds-sortable')?.getAttribute('aria-label')).toBe('Column 2 of Columns 1');
    });

    it('names the list, each block (its type and the start of its text) and describes the keys', async () => {
      const builder = await mountBuilder(`${p('Hello world')}\n<!-- km:separator /-->`, 'label="Page"');
      const list = rootList(builder) as HTMLElement;
      expect(list.getAttribute('role')).toBe('list');
      expect(list.getAttribute('aria-label')).toBe('Page');
      expect(itemsOf(list).map(element => [element.getAttribute('role'), element.getAttribute('aria-label'), element.tabIndex])).toEqual([
        ['listitem', 'Paragraph: Hello world', 0],
        ['listitem', 'Separator', 0],
      ]);
      const description = document.getElementById(item(builder, 0).getAttribute('aria-describedby')?.split(' ').pop() ?? '');
      expect(description?.textContent).toContain('Up and Down arrows go to the previous and next block.');
      if (hasAccessibilityTree) {
        const node = await accessibleNode(`[data-key="${item(builder, 0).dataset.key}"]`);
        expect([node?.role, node?.name]).toEqual(['listitem', 'Paragraph: Hello world']);
      }
    });
  });

  describe('opaque blocks', () => {
    it('shows an unknown block as text in a box that says so, with nothing of its source as markup', async () => {
      const source = '<!-- km:acme/x {"a":1} -->\n<img src=x onerror="window.__opaque = 1"><script>window.__opaque = 2</script><b>bold</b>\n<!-- /km:acme/x -->';
      const builder = await mountBuilder(`${p('Before')}\n${source}`);
      const opaque = item(builder, 1);
      expect(opaque.classList.contains('--opaque')).toBe(true);
      expect(opaque.getAttribute('aria-label')).toBe('Unknown block “acme/x”');
      expect(opaque.querySelector('.km-block-builder__opaque-title')?.textContent).toBe('Unknown block “acme/x”');
      expect(opaque.querySelector('.km-block-builder__source')?.textContent).toBe(source);
      expect(opaque.querySelectorAll('img, script, b, km-editor, [contenteditable]').length).toBe(0);
      await nextFrame();
      expect((window as { __opaque?: number }).__opaque).toBeUndefined();
      expect(builder.value).toBe(`${p('Before')}\n${source}`);
    });

    it('the label of an unknown type is text too', async () => {
      const builder = await mountBuilder('<!-- km:acme/img-src-x-onerror -->\nx\n<!-- /km:acme/img-src-x-onerror -->');
      expect(item(builder, 0).querySelectorAll('img').length).toBe(0);
    });
  });

  describe('the value contract', () => {
    it('gives back the string it was given, verbatim, until the first change; then the canonical form', async () => {
      const given = `\n\n<!-- km:paragraph   -->\nOne\n<!-- /km:paragraph -->\r\n\r\n<!-- km:heading {"level":2} -->\nTwo\n<!-- /km:heading -->\n`;
      const builder = await mountBuilder(given);
      expect(builder.value).toBe(given);
      const inputs = record(builder, 'kmInput');
      // Focusing, moving through the blocks and leaving do not change it.
      item(builder, 0).focus();
      await settle(builder);
      await userEvent.keyboard('{ArrowDown}');
      expect(builder.value).toBe(given);
      expect(inputs).toEqual([]);

      await (item(builder, 1).querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'end' });
      await nextFrame();
      await userEvent.keyboard('!');
      expect(builder.value).toBe(`${p('One')}\n${p('Two!', 'heading')}`);
      expect(inputs).toEqual([builder.value]);
    });

    it('the value of a block edited is the editor’s; the other blocks keep their source exactly', async () => {
      const markdown = '<!-- km:paragraph {"textType":"markdown"} -->\n__bold__  and *it*\n<!-- /km:paragraph -->';
      const builder = await mountBuilder(`${markdown}\n${p('a')}`);
      await (item(builder, 1).querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'end' });
      await nextFrame();
      await userEvent.keyboard('b');
      expect(builder.value).toBe(`${markdown}\n${p('ab')}`);
    });

    it('setting the value it has does nothing; setting another replaces the blocks without kmInput', async () => {
      const builder = await mountBuilder(p('a'));
      const inputs = record(builder, 'kmInput');
      const editor = item(builder, 0).querySelector('km-editor');
      builder.value = p('a');
      await settle(builder);
      expect(item(builder, 0).querySelector('km-editor')).toBe(editor);
      builder.value = p('b');
      await settle(builder);
      expect(texts(builder)).toEqual(['b']);
      expect(inputs).toEqual([]);
    });

    it('reports what it could not read as it was with kmError (content-dropped)', async () => {
      const errors: EditorErrorDetail[] = [];
      const builder = await mount<Builder>('<km-block-builder></km-block-builder>');
      builder.addEventListener('kmError', event => errors.push((event as CustomEvent<EditorErrorDetail>).detail));
      builder.value = '<!-- km:image {"src":"javascript:alert(1)","alt":"A"} /-->';
      await settle(builder);
      expect(errors.map(error => [error.code, error.cause])).toEqual([['content-dropped', [{ kind: 'attr', name: 'image.src', count: 1, fallback: '""' }]]]);
      // Read, the value is still the string given.
      expect(builder.value).toBe('<!-- km:image {"src":"javascript:alert(1)","alt":"A"} /-->');
    });

    it('reports the losses of a value given as an attribute once it is loaded', async () => {
      const errors: string[] = [];
      document.addEventListener('kmError', event => errors.push((event as CustomEvent<EditorErrorDetail>).detail.code), { once: true });
      await mount(`<km-block-builder value='<!-- km:heading {"level":9} -->\nT\n<!-- /km:heading -->'></km-block-builder>`);
      expect(errors).toEqual(['content-dropped']);
    });
  });

  describe('getDocument() and setDocument()', () => {
    it('gives the JSON form, and takes it back', async () => {
      const builder = await mountBuilder(`${p('One')}\n<!-- km:separator /-->`);
      expect(await builder.getDocument()).toEqual({
        format: 'k-meleon/blocks',
        version: 1,
        blocks: [{ type: 'paragraph', textType: 'plain', value: 'One' }, { type: 'separator' }],
      });
      const inputs = record(builder, 'kmInput');
      const losses = await builder.setDocument({
        format: 'k-meleon/blocks',
        version: 1,
        blocks: [
          { type: 'heading', attrs: { level: 1 }, textType: 'plain', value: 'Title' },
          { type: 'image', attrs: { src: 'javascript:x', alt: 'A' } },
        ],
      });
      await settle(builder);
      expect(losses).toEqual([{ kind: 'attr', name: 'image.src', count: 1, fallback: '""' }]);
      expect(texts(builder)).toEqual(['Title', null]);
      expect(builder.value).toBe('<!-- km:heading {"level":1} -->\nTitle\n<!-- /km:heading -->\n<!-- km:image {"alt":"A"} /-->');
      expect(inputs).toEqual([]);
    });

    it('takes the JSON as text; refuses what is not a document of the format, changing nothing', async () => {
      const builder = await mountBuilder(p('Kept'));
      await builder.setDocument(JSON.stringify({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'paragraph', textType: 'plain', value: 'From text' }] }));
      await settle(builder);
      expect(texts(builder)).toEqual(['From text']);
      await expect(builder.setDocument('{"format":"other"}')).rejects.toThrow(TypeError);
      await settle(builder);
      expect(texts(builder)).toEqual(['From text']);
    });
  });

  describe('readonly and disabled', () => {
    it('readonly: no toolbar, no "+", no handle, read-only editors; the blocks are still reached, and not picked up', async () => {
      const builder = await mountBuilder(`${p('a')}\n${p('b')}`, 'readonly');
      const first = item(builder, 0);
      first.focus();
      await settle(builder);
      expect(builder.querySelectorAll('.km-block-builder__toolbar, .km-block-builder__inserter, .km-block-builder__insert-before, .km-block-builder__handle').length).toBe(0);
      expect((first.querySelector('km-editor') as HTMLKmEditorElement).readonly).toBe(true);
      expect(rootList(builder)?.hasAttribute('drag')).toBe(false);
      await userEvent.keyboard(' ');
      expect(first.classList.contains('--grabbed')).toBe(false);
      await userEvent.keyboard('{ArrowDown}');
      expect(document.activeElement).toBe(item(builder, 1));
      expect(builder.classList.contains('--readonly')).toBe(true);
    });

    it('disabled: disabled editors, nothing to change, and nothing submitted', async () => {
      const form = await mount<HTMLFormElement>('<form><km-block-builder name="page" disabled></km-block-builder></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      builder.value = p('a');
      await settle(builder);
      expect((item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).disabled).toBe(true);
      expect(builder.querySelectorAll('.km-block-builder__inserter').length).toBe(0);
      expect(new FormData(form).has('page')).toBe(false);
      builder.disabled = false;
      await settle(builder);
      expect(new FormData(form).get('page')).toBe(p('a'));
      expect(builder.querySelectorAll('.km-block-builder__inserter').length).toBe(1);
    });
  });

  describe('the form', () => {
    it('submits its value under its name; the editors of the blocks submit nothing of their own', async () => {
      const form = await mount<HTMLFormElement>('<form><km-block-builder name="page"></km-block-builder></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      builder.value = `  ${p('a')}  `;
      await settle(builder);
      expect(entriesOf(form)).toEqual([['page', `  ${p('a')}  `]]);
      await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'end' });
      await nextFrame();
      await userEvent.keyboard('b');
      expect(entriesOf(form)).toEqual([['page', p('ab')]]);
    });

    it('a form reset gives back the first value', async () => {
      const form = await mount<HTMLFormElement>('<form><km-block-builder name="page"></km-block-builder></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      builder.value = p('first');
      await settle(builder);
      await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'end' });
      await nextFrame();
      await userEvent.keyboard('!');
      expect(builder.value).toBe(p('first!'));
      form.reset();
      await settle(builder);
      expect(builder.value).toBe(p('first'));
      expect(texts(builder)).toEqual(['first']);
    });

    it('required: an empty builder (no block, or empty text blocks) is invalid; a block of content makes it valid', async () => {
      const form = await mount<HTMLFormElement>('<form><km-block-builder name="page" required></km-block-builder></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      await settle(builder);
      expect(builder.validity.valueMissing).toBe(true);
      expect(form.checkValidity()).toBe(false);
      builder.value = p('');
      await settle(builder);
      expect(builder.validity.valueMissing).toBe(true);
      builder.value = '<!-- km:separator /-->';
      await settle(builder);
      expect(builder.validity.valueMissing).toBe(false);
      expect(await builder.checkValidity()).toBe(true);
      builder.readonly = true;
      builder.value = '';
      await settle(builder);
      expect(builder.willValidate).toBe(false);
    });

    it('emptied by typing, a required builder shows it is invalid at once', async () => {
      const form = await mount<HTMLFormElement>('<form><km-block-builder name="page" required></km-block-builder></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      builder.value = p('a');
      await settle(builder);
      expect(builder.classList.contains('--invalid')).toBe(false);
      await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'end' });
      await nextFrame();
      await userEvent.keyboard('{Backspace}');
      await nextFrame();
      expect([builder.validity.valid, builder.classList.contains('--invalid')]).toEqual([false, true]);
      await userEvent.keyboard('b');
      await nextFrame();
      expect([builder.validity.valid, builder.classList.contains('--invalid')]).toEqual([true, false]);
    });

    it('a disabled fieldset disables it', async () => {
      const form = await mount<HTMLFormElement>('<form><fieldset disabled><km-block-builder name="page"></km-block-builder></fieldset></form>');
      const builder = form.querySelector('km-block-builder') as Builder;
      builder.value = p('a');
      await settle(builder);
      expect(builder.classList.contains('--disabled')).toBe(true);
      expect(new FormData(form).has('page')).toBe(false);
    });
  });

  describe('accessible names', () => {
    it('follow a transform and other labels', async () => {
      const builder = await mountBuilder('<!-- km:heading -->\nTitle\n<!-- /km:heading -->');
      const block = item(builder, 0);
      block.focus();
      await settle(builder);
      (builder.querySelector('[data-action="transform"]') as HTMLElement).click();
      await settle(builder);
      const entry = Array.from(builder.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(candidate => candidate.textContent === 'Paragraph') as HTMLElement;
      entry.click();
      await settle(builder);
      expect([block.getAttribute('data-label'), block.getAttribute('aria-label')]).toEqual(['Paragraph: Title', 'Paragraph: Title']);
      builder.labels = fr;
      await settle(builder);
      expect([block.getAttribute('data-label'), block.getAttribute('aria-label')]).toEqual(['Paragraphe\u00a0: Title', 'Paragraphe\u00a0: Title']);
    });
  });

  describe('texts', () => {
    it('takes its texts and those of its editors from labels; k-meleon/labels/fr has them in French', async () => {
      const builder = await mountBuilder(`${p('Bonjour')}\n<!-- km:acme/x -->\n<!-- /km:acme/x -->`);
      builder.labels = fr;
      item(builder, 0).focus();
      await settle(builder);
      expect(rootList(builder)?.getAttribute('aria-label')).toBe('Blocs de la page');
      expect(item(builder, 0).getAttribute('aria-label')).toBe('Paragraphe\u00a0: Bonjour');
      expect(item(builder, 1).getAttribute('aria-label')).toBe('Bloc inconnu «\u00a0acme/x\u00a0»');
      expect(builder.querySelector('.km-block-builder__toolbar')?.getAttribute('aria-label')).toBe('Outils du bloc');
      expect(builder.querySelector('[data-action="moveUp"]')?.getAttribute('aria-label')).toBe('Monter');
      expect(builder.querySelector(':scope > .km-block-builder__inserter .km-block-builder__insert')?.textContent).toBe('Ajouter un bloc');
      expect(document.getElementById(item(builder, 0).getAttribute('aria-describedby')?.split(' ').pop() ?? '')?.textContent).toContain('Flèches haut et bas');
    });
  });
});
