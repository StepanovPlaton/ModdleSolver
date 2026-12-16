import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearCachedResult,
  getCachedResult,
  setCachedResult,
} from '../src/background/cache';
import type { SolveResult } from '../src/shared/types';
import { installChromeMock } from './helpers/chrome-mock';

let mock: ReturnType<typeof installChromeMock>;

beforeEach(() => {
  mock = installChromeMock();
});

function result(createdAt: number): SolveResult {
  return {
    kind: 'truefalse',
    explanation: 'Объяснение.',
    answer: { kind: 'truefalse', value: true },
    model: 'm',
    createdAt,
    incompleteContext: false,
    warnings: [],
  };
}

describe('session cache', () => {
  it('stores and reads results by question key', async () => {
    await setCachedResult('site|attempt|slot|hash', result(1));
    const cached = await getCachedResult('site|attempt|slot|hash');
    expect(cached?.answer).toEqual({ kind: 'truefalse', value: true });

    await clearCachedResult('site|attempt|slot|hash');
    expect(await getCachedResult('site|attempt|slot|hash')).toBeNull();
  });

  it('ignores malformed cache entries', async () => {
    await mock.storage.session.set({ 'ms_solve_weird': { foo: 'bar' } });
    expect(await getCachedResult('weird')).toBeNull();
  });

  it('trims old entries when the cache grows', async () => {
    for (let index = 0; index < 85; index += 1) {
      await setCachedResult(`key-${index}`, result(index));
    }
    const entries = Object.keys(mock.storage.session.snapshot()).filter((key) =>
      key.startsWith('ms_solve_'),
    );
    expect(entries.length).toBe(80);
    expect(await getCachedResult('key-0')).toBeNull();
    expect(await getCachedResult('key-84')).not.toBeNull();
  });
});
