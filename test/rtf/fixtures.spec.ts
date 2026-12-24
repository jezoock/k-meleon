// The RTF type on documents in the manner of the word processors that write it (KM-13): what it reads from each, that nothing
// hidden comes through, and that what it writes reads back as the same document.

import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { rtf } from '../../src/types/rtf';
import { FIXTURES, HIDDEN } from './fixtures';

const read = (value: string) => readValue(rtf, value);
const write = (document: ReturnType<typeof read>) => writeValue(rtf, document);

describe('the RTF type on documents of word processors', () => {
  it.each(FIXTURES.map(fixture => [fixture.name, fixture] as const))('reads a document of %s', (_name, fixture) => {
    expect(read(fixture.rtf)).toEqual(fixture.document);
  });

  it.each(FIXTURES.map(fixture => [fixture.name, fixture] as const))('reads nothing hidden from a document of %s, and writes it again as itself', (_name, fixture) => {
    const document = read(fixture.rtf);
    const json = JSON.stringify(document);
    for (const word of HIDDEN) expect(json).not.toContain(word);
    const written = write(document);
    for (const word of HIDDEN) expect(written).not.toContain(word);
    expect(read(written)).toEqual(document);
    expect(write(read(written))).toBe(written);
  });

  it('reads each with a line end of another platform as with its own', () => {
    for (const fixture of FIXTURES) expect(read(fixture.rtf.replace(/\n/g, '\r\n'))).toEqual(fixture.document);
  });
});
