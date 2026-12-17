import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { readValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
it('dbg', () => {
  const out: string[] = [];
  for (const src of JSON.parse(process.env.SRCS ?? '[]')) out.push(JSON.stringify(src) + ' => ' + JSON.stringify(readValue(markdown, src).content));
  writeFileSync('/tmp/claude-0/s/600131390425/scratchpad/dbg.txt', out.join('\n'));
});
