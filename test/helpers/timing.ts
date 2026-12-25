// Performance guards that hold on a slow or busy machine: instead of a budget in milliseconds, an input of a size is timed
// against the same input four times smaller, in the same run. Linear work takes about four times as long, quadratic work
// sixteen. The fastest of a few runs of each counts, the runs of the two inputs taken in turn: a pause of the machine (a
// collection, another test file) lands on both alike, and the first run of the large input, which also compiles the code
// it runs, is not the one compared when it is too slow.

import { expect } from 'vitest';

/** How many times longer the input four times larger may take: between linear (4) and quadratic (16). */
const MAX_GROWTH = 10;
/** Below this, in milliseconds, a time is noise: the smaller input counts as at least this long. */
const FLOOR = 25;
/** A hang guard, far above what any of these inputs takes. */
const CEILING = 10_000;
/** How many times the smaller input is run; the large one is run again after each while the ratio is too high. */
const RUNS = 3;

const timed = (work: () => unknown): number => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

/**
 * Checks that `run` takes about linear time on `input(size)`, against `input(size / 4)`. When the large input is done in
 * less than the smallest time the check can fail at (`FLOOR * MAX_GROWTH`), nothing else is timed: run again, it could
 * only be faster. A `ceiling`, in milliseconds, also bounds the fastest run of the large input: linear work with a constant
 * far too large (each character of the input read thousands of times) is caught too. Keep it far above what the input
 * takes, so that a slow machine passes.
 */
export const expectLinearTime = <T>(input: (size: number) => T, run: (value: T) => unknown, size: number, label = '', ceiling = CEILING): void => {
  const large = input(size);
  let time = timed(() => run(large));
  expect(time, `${label} (hang guard)`).toBeLessThan(CEILING);
  if (time < Math.min(ceiling, FLOOR * MAX_GROWTH)) return;
  // Above the ceiling, a few runs more: the fastest counts.
  for (let i = 0; i < RUNS && time >= ceiling; i++)
    time = Math.min(
      time,
      timed(() => run(large)),
    );
  expect(time, `${label}: ${time.toFixed(0)} ms, above the ceiling of ${ceiling} ms`).toBeLessThan(ceiling);
  if (time < FLOOR * MAX_GROWTH) return;
  const small = input(Math.floor(size / 4));
  let base = Infinity;
  for (let i = 0; i < RUNS; i++) {
    base = Math.min(
      base,
      timed(() => run(small)),
    );
    // A further run of the large input can only lower the ratio: only while it is too high.
    if (time / Math.max(base, FLOOR) >= MAX_GROWTH)
      time = Math.min(
        time,
        timed(() => run(large)),
      );
  }
  base = Math.max(base, FLOOR);
  expect(time / base, `${label}: ${base.toFixed(0)} ms, then ${time.toFixed(0)} ms for four times the input`).toBeLessThan(MAX_GROWTH);
};

/** `expectLinearTime()` for work that ends with its promise: what comes after an `await` is timed too. */
export const expectLinearTimeAsync = async <T>(input: (size: number) => T, run: (value: T) => Promise<unknown>, size: number, label = ''): Promise<void> => {
  const timedAsync = async (value: T): Promise<number> => {
    const start = performance.now();
    await run(value);
    return performance.now() - start;
  };
  const large = input(size);
  let time = await timedAsync(large);
  expect(time, `${label} (hang guard)`).toBeLessThan(CEILING);
  if (time < FLOOR * MAX_GROWTH) return;
  const small = input(Math.floor(size / 4));
  let base = Infinity;
  for (let i = 0; i < RUNS; i++) {
    base = Math.min(base, await timedAsync(small));
    if (time / Math.max(base, FLOOR) >= MAX_GROWTH) time = Math.min(time, await timedAsync(large));
  }
  base = Math.max(base, FLOOR);
  expect(time / base, `${label}: ${base.toFixed(0)} ms, then ${time.toFixed(0)} ms for four times the input`).toBeLessThan(MAX_GROWTH);
};
