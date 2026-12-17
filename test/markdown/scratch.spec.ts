import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
import { cases } from './cases';
import { fromCommonMark, fromDocument } from './normalize';

describe('scratch', () => {
  it('reports', () => {
    const out: string[] = [];
    let ok = 0;
    for (const c of cases) {
      let km: unknown;
      let cm: unknown;
      let err = '';
      try {
        km = fromDocument(readValue(markdown, c.source));
        cm = fromCommonMark(c.source);
      } catch (e) {
        err = String(e);
      }
      if (!err && JSON.stringify(km) === JSON.stringify(cm)) {
        ok++;
        continue;
      }
      out.push(`### ${c.section} / ${c.name}\n${JSON.stringify(c.source)}\nKM: ${err || JSON.stringify(km)}\nCM: ${JSON.stringify(cm)}\n`);
    }
    writeFileSync('/tmp/claude-0/s/600131390425/scratchpad/report.txt', `ok ${ok} / ${cases.length}\n\n${out.join('\n')}`);
  });
});
