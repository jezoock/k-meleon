import { describe, expect, expectTypeOf, it } from 'vitest';
import type { KmEditorCustomEvent, PromptDetail, ValueChangeDetail } from './index';
import * as api from './index';

// The package root: what `import … from 'k-meleon'` gives. `npm run check:build` checks the same of the built declarations.

describe('the package root', () => {
  it('exports the type of the events of <km-editor>, typed with the detail and the target', () => {
    expectTypeOf<KmEditorCustomEvent<ValueChangeDetail>>().toExtend<CustomEvent<ValueChangeDetail>>();
    expectTypeOf<KmEditorCustomEvent<ValueChangeDetail>['detail']>().toEqualTypeOf<ValueChangeDetail>();
    expectTypeOf<KmEditorCustomEvent<PromptDetail>['target']>().toEqualTypeOf<HTMLKmEditorElement>();
    // A handler of the `kmPrompt` event, as the typings of the element have it.
    const onPrompt = (event: KmEditorCustomEvent<PromptDetail>) => event.detail.cancel();
    expectTypeOf(onPrompt).parameter(0).toExtend<CustomEvent<PromptDetail>>();
  });

  it('is types only for the events: nothing more at run time than the registry, defineTextType(), readEntities() and the errors', () => {
    expect(Object.keys(api).sort()).toEqual([
      'CORE_COMMAND_IDS',
      'ConversionError',
      'ENTITY_KIND',
      'ENTITY_SCHEME',
      'MAX_ENTITY_ID_LENGTH',
      'MAX_ENTITY_LABEL_LENGTH',
      'MAX_URL_LENGTH',
      'SAFE_URL_SCHEMES',
      'TEXT_TYPE_NAME',
      'TextTypeDefinitionError',
      'VERSION',
      'createTextTypeRegistry',
      'defineTextType',
      'inputRulesOf',
      'isSafeUrl',
      'readEntities',
      'registerTextType',
      'resolveTextType',
      'syntaxInputRules',
    ]);
  });
});
