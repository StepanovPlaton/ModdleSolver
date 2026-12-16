import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/shared/errors';
import type { SolveBroadcast } from '../src/shared/messaging';
import type { ApiConfig, ExtractedQuestion, SolveResult } from '../src/shared/types';
import { SolveQueue, type SolverDependencies } from '../src/background/solver';
import { makeQuestion } from './helpers/questions';

const config: ApiConfig = {
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'key',
  model: 'vision-model',
  timeoutMs: 1000,
};

function question(slot: string, key = `key-${slot}`): ExtractedQuestion {
  const value = makeQuestion({ kind: 'truefalse' });
  value.slotId = slot;
  value.key = key;
  return value;
}

function result(key: string): SolveResult {
  return {
    kind: 'truefalse',
    explanation: 'Короткое объяснение.',
    answer: { kind: 'truefalse', value: true },
    model: config.model,
    createdAt: Date.now(),
    incompleteContext: false,
    warnings: [key],
  };
}

function makeDeps(overrides: Partial<SolverDependencies> = {}): {
  deps: SolverDependencies;
  broadcasts: SolveBroadcast[];
} {
  const broadcasts: SolveBroadcast[] = [];
  const deps: SolverDependencies = {
    getConfig: async () => config,
    runRequest: vi.fn(async (currentQuestion: ExtractedQuestion) => result(currentQuestion.key)),
    getCached: vi.fn(async () => null),
    setCached: vi.fn(async () => undefined),
    clearCached: vi.fn(async () => undefined),
    broadcast: (update) => {
      broadcasts.push(update);
    },
    ...overrides,
  };
  return { deps, broadcasts };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SolveQueue', () => {
  it('serves a cached result without calling the model', async () => {
    const cached = result('key-1');
    const { deps, broadcasts } = makeDeps({ getCached: async () => cached });
    const queue = new SolveQueue(deps);

    const status = await queue.enqueue({
      requestId: 'r1',
      question: question('1'),
      regenerate: false,
    });

    expect(status).toBe('cached');
    expect(deps.runRequest).not.toHaveBeenCalled();
    expect(broadcasts.at(-1)).toMatchObject({
      state: 'done',
      questionKey: 'key-1',
      result: cached,
    });
  });

  it('deduplicates concurrent requests for the same question', async () => {
    let release: (value: SolveResult) => void = () => undefined;
    const pending = new Promise<SolveResult>((resolve) => {
      release = resolve;
    });
    const runRequest = vi.fn(async () => pending);
    const { deps } = makeDeps({ runRequest });
    const queue = new SolveQueue(deps);

    const first = queue.enqueue({ requestId: 'r1', question: question('1'), regenerate: false });
    const second = queue.enqueue({ requestId: 'r2', question: question('1'), regenerate: false });
    expect(await first).toBe('queued');
    expect(await second).toBe('duplicate');

    await flush();
    expect(runRequest).toHaveBeenCalledTimes(1);
    release(result('key-1'));
    await flush();
  });

  it('starts different questions concurrently up to the limit', async () => {
    const order: string[] = [];
    const resolvers = new Map<string, (value: SolveResult) => void>();
    const runRequest = vi.fn((currentQuestion: ExtractedQuestion) => {
      order.push(`start-${currentQuestion.slotId}`);
      return new Promise<SolveResult>((resolve) => {
        resolvers.set(currentQuestion.slotId, (value) => {
          order.push(`end-${currentQuestion.slotId}`);
          resolve(value);
        });
      });
    });
    const { deps } = makeDeps({ runRequest });
    const queue = new SolveQueue(deps);

    for (const slot of ['1', '2', '3', '4', '5']) {
      await queue.enqueue({
        requestId: `r${slot}`,
        question: question(slot),
        regenerate: false,
      });
    }
    await flush();

    expect(order).toEqual(['start-1', 'start-2', 'start-3']);
    expect(queue.activeCount).toBe(3);
    expect(queue.queuedCount).toBe(2);

    resolvers.get('2')?.(result('key-2'));
    await flush();
    expect(order).toEqual(['start-1', 'start-2', 'start-3', 'end-2', 'start-4']);

    resolvers.get('1')?.(result('key-1'));
    await flush();
    expect(order).toEqual([
      'start-1',
      'start-2',
      'start-3',
      'end-2',
      'start-4',
      'end-1',
      'start-5',
    ]);
    expect(order.filter((entry) => entry.startsWith('start-'))).toEqual([
      'start-1',
      'start-2',
      'start-3',
      'start-4',
      'start-5',
    ]);

    for (const slot of ['3', '4', '5']) {
      resolvers.get(slot)?.(result(`key-${slot}`));
    }
    await flush();
    expect(order.filter((entry) => entry.startsWith('end-'))).toHaveLength(5);
  });

  it('cancels an active request and accepts a reload for the same question', async () => {
    const resolvers: Array<(value: SolveResult) => void> = [];
    const runRequest = vi.fn(
      () =>
        new Promise<SolveResult>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const cancelRequest = vi.fn();
    const { deps, broadcasts } = makeDeps({ runRequest, cancelRequest });
    const queue = new SolveQueue(deps);

    await queue.enqueue({ requestId: 'r1', question: question('1'), regenerate: false });
    await flush();
    queue.cancel('r1');
    expect(cancelRequest).toHaveBeenCalledWith('r1');
    expect(broadcasts.some((update) => update.requestId === 'r1' && update.state === 'canceled'))
      .toBe(true);

    const status = await queue.enqueue({
      requestId: 'r2',
      question: question('1'),
      regenerate: true,
    });
    expect(status).toBe('queued');
    await flush();
    expect(runRequest).toHaveBeenCalledTimes(2);

    resolvers[0]?.(result('key-1'));
    await flush();
    resolvers[1]?.(result('key-1'));
    await flush();

    expect(
      broadcasts.filter((update) => update.requestId === 'r2' && update.state === 'done'),
    ).toHaveLength(1);
    expect(broadcasts.some((update) => update.requestId === 'r1' && update.state === 'done'))
      .toBe(false);
  });

  it('reports configuration errors without calling the model', async () => {
    const { deps, broadcasts } = makeDeps({ getConfig: async () => null });
    const queue = new SolveQueue(deps);

    await queue.enqueue({ requestId: 'r1', question: question('1'), regenerate: false });
    await flush();

    expect(deps.runRequest).not.toHaveBeenCalled();
    expect(broadcasts.some((update) => update.state === 'error')).toBe(true);
    expect(broadcasts.at(-1)?.error).toContain('настройка');
  });

  it('maps model errors to user-facing messages and caches successful results', async () => {
    const failure = vi.fn(async () => {
      throw new ApiError('unauthorized', 'bad key');
    });
    const first = makeDeps({ runRequest: failure });
    const firstQueue = new SolveQueue(first.deps);
    await firstQueue.enqueue({ requestId: 'r1', question: question('1'), regenerate: false });
    await flush();
    expect(first.broadcasts.at(-1)).toMatchObject({ state: 'error' });
    expect(first.broadcasts.at(-1)?.error).toContain('Ключ API');

    const success = makeDeps();
    const secondQueue = new SolveQueue(success.deps);
    await secondQueue.enqueue({ requestId: 'r2', question: question('2'), regenerate: false });
    await flush();
    expect(success.deps.setCached).toHaveBeenCalledWith('key-2', expect.any(Object));
    expect(success.broadcasts.at(-1)).toMatchObject({ state: 'done' });
  });

  it('clears the cache for reload and cancels queued jobs beyond the limit', async () => {
    const resolvers: Array<(value: SolveResult) => void> = [];
    const runRequest = vi.fn(
      () =>
        new Promise<SolveResult>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const { deps, broadcasts } = makeDeps({ runRequest });
    const queue = new SolveQueue(deps);

    await queue.enqueue({ requestId: 'r1', question: question('1'), regenerate: false });
    await queue.enqueue({ requestId: 'r2', question: question('2'), regenerate: true });
    await queue.enqueue({ requestId: 'r3', question: question('3'), regenerate: false });
    await queue.enqueue({ requestId: 'r4', question: question('4'), regenerate: false });
    await flush();

    expect(deps.clearCached).toHaveBeenCalledWith('key-2');
    expect(runRequest).toHaveBeenCalledTimes(3);
    expect(queue.queuedCount).toBe(1);

    queue.cancel('r4');
    expect(
      broadcasts.some((update) => update.requestId === 'r4' && update.state === 'canceled'),
    ).toBe(true);
    expect(queue.queuedCount).toBe(0);

    for (const resolve of resolvers) {
      resolve(result('key'));
    }
    await flush();
    expect(runRequest).toHaveBeenCalledTimes(3);
  });
});
