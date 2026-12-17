import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
it('dbg', () => {
  const srcs: string[] = JSON.parse(process.env.SRCS ?? '[]');
  let out = '';
  for (const s of srcs) {
    const d = readValue(markdown, s);
    const w = writeValue(markdown, d);
    out += ['SRC', JSON.stringify(s), '\nDOC', JSON.stringify(d.content), '\nOUT', JSON.stringify(w), '\nRE ', JSON.stringify(readValue(markdown, w).content)].join(' ') + '\n';
  }
  writeFileSync('/tmp/claude-0/s/600131390425/scratchpad/dbg.txt', out);
});
