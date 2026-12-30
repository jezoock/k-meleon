import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as declared from '../../scripts/declarations/autocomplete';
import * as code from './index';

// The declarations of `k-meleon/autocomplete` are written by hand (scripts/declarations/autocomplete.d.ts): what a consumer
// compiles against, and what the report of the public API reads. They are those of the code, checked by `npm run typecheck`
// (tsc, under `strict` too: tsconfig.strict.json), both ways: a parameter added, made optional or widened in the code and not
// there fails, as does the reverse (ADR 0012). A type-only export added to or removed from either is not compared here: the
// report of the public API shows it (`npm run check:api`).

describe('the declarations of k-meleon/autocomplete', () => {
  it('declare each export of the code, with its type', () => {
    expectTypeOf<keyof typeof code>().toEqualTypeOf<keyof typeof declared>();
    expectTypeOf<typeof code.createAutocomplete>().toEqualTypeOf<typeof declared.createAutocomplete>();
    expectTypeOf<typeof code.staticSource>().toEqualTypeOf<typeof declared.staticSource>();
    expectTypeOf<typeof code.jsonSource>().toEqualTypeOf<typeof declared.jsonSource>();
    expectTypeOf<typeof code.characterNames>().toEqualTypeOf<typeof declared.characterNames>();
    expectTypeOf<typeof code.AUTOCOMPLETE_LABELS>().toExtend<typeof declared.AUTOCOMPLETE_LABELS>();
    expectTypeOf<keyof typeof code.AUTOCOMPLETE_LABELS>().toEqualTypeOf<keyof typeof declared.AUTOCOMPLETE_LABELS>();
    // The exports listed above, so that a new one is compared too.
    expect(Object.keys(code).sort()).toEqual(['AUTOCOMPLETE_LABELS', 'characterNames', 'createAutocomplete', 'jsonSource', 'staticSource']);
  });
});
