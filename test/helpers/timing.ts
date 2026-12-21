// Performance guards that hold on a slow or busy machine: instead of a budget in milliseconds, an input of a size is timed
// against the same input four times smaller, in the same run. Linear work takes about four times as long, quadratic work
// sixteen; the fastest of three runs of each leaves out the pauses of the machine.

import { expect } from 'vitest';

/** How many times longer the input four times larger may take: between linear (4) and quadratic (16). */
const MAX_GROWTH = 10;
/** Below this, in milliseconds, a time is noise: the smaller input counts as at least this long. */
const FLOOR = 25;
/** A hang guard, far above what any of these inputs takes. */
const CEILING = 10_000;
const RUNS = 3;

const fastest = (work: () => unknown, runs: number): number => {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    work();
    best = Math.min(best, performance.now() - start);
  }
  return best;
};

/**
 * Checks that `run` takes about linear time on `input(size)`, against `input(size / 4)`. The large input is run again only
 * while the ratio is too high, since a further run can only lower it. When it is done in less than the smallest time the
 * check can fail at (`FLOOR * MAX_GROWTH`), nothing else is timed.
 */
export const expectLinearTime = <T>(input: (size: number) => T, run: (value: T) => unknown, size: number, label = ''): void => {
  const large = input(size);
  let time = fastest(() => run(large), 1);
  expect(time, `${label} (hang guard)`).toBeLessThan(CEILING);
  if (time < FLOOR * MAX_GROWTH) return;
  const small = input(Math.floor(size / 4));
  const base = Math.max(
    fastest(() => run(small), RUNS),
    FLOOR,
  );
  for (let i = 1; i < RUNS && time / base >= MAX_GROWTH; i++)
    time = Math.min(
      time,
      fastest(() => run(large), 1),
    );
  expect(time / base, `${label}: ${base.toFixed(0)} ms, then ${time.toFixed(0)} ms for four times the input`).toBeLessThan(MAX_GROWTH);
};
