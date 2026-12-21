import { userMessage } from '../shared/errors';
import type { SolveBroadcast } from '../shared/messaging';
import type { SolverConfig, ExtractedQuestion, SolveResult } from '../shared/types';

export const MAX_CONCURRENT_SOLVES = 3;

export interface SolveJob {
  requestId: string;
  question: ExtractedQuestion;
  regenerate: boolean;
  tabId?: number;
}

export interface SolverDependencies {
  getConfig: () => Promise<SolverConfig | null>;
  runRequest: (question: ExtractedQuestion, config: SolverConfig, requestId: string) => Promise<SolveResult>;
  getCached: (questionKey: string) => Promise<SolveResult | null>;
  setCached: (questionKey: string, result: SolveResult) => Promise<void>;
  clearCached: (questionKey: string) => Promise<void>;
  cancelRequest?: (requestId: string) => void;
  broadcast: (update: SolveBroadcast, tabId?: number) => void;
}

export type EnqueueResult = 'queued' | 'duplicate' | 'cached';

export class SolveQueue {
  private readonly deps: SolverDependencies;
  private readonly queue: SolveJob[] = [];
  private readonly active = new Map<string, SolveJob>();
  private readonly keyRefs = new Map<string, number>();
  private readonly canceled = new Set<string>();
  private readonly released = new Set<string>();

  constructor(deps: SolverDependencies) {
    this.deps = deps;
  }

  get activeCount(): number {
    return this.active.size;
  }

  get queuedCount(): number {
    return this.queue.length;
  }

  async enqueue(job: SolveJob): Promise<EnqueueResult> {
    const key = job.question.key;
    if ((this.keyRefs.get(key) ?? 0) > 0) {
      return 'duplicate';
    }
    this.incrementKey(key);

    if (!job.regenerate) {
      const cached = await this.deps.getCached(key);
      if (cached) {
        this.decrementKey(key);
        this.deps.broadcast(
          {
            target: 'content',
            type: 'solve:update',
            requestId: job.requestId,
            questionKey: key,
            state: 'done',
            result: cached,
          },
          job.tabId,
        );
        return 'cached';
      }
    } else {
      await this.deps.clearCached(key);
    }

    this.queue.push(job);
    this.broadcast(job, 'queued');
    this.pump();
    return 'queued';
  }

  cancel(requestId: string): void {
    const index = this.queue.findIndex((job) => job.requestId === requestId);
    if (index >= 0) {
      const [job] = this.queue.splice(index, 1);
      if (job) {
        this.decrementKey(job.question.key);
        this.broadcast(job, 'canceled');
      }
      return;
    }

    const job = this.active.get(requestId);
    if (!job || this.canceled.has(requestId)) {
      return;
    }
    this.canceled.add(requestId);
    this.released.add(requestId);
    this.decrementKey(job.question.key);
    this.deps.cancelRequest?.(requestId);
    this.broadcast(job, 'canceled');
  }

  private incrementKey(key: string): void {
    this.keyRefs.set(key, (this.keyRefs.get(key) ?? 0) + 1);
  }

  private decrementKey(key: string): void {
    const next = (this.keyRefs.get(key) ?? 0) - 1;
    if (next <= 0) {
      this.keyRefs.delete(key);
    } else {
      this.keyRefs.set(key, next);
    }
  }

  private releaseJobKey(job: SolveJob): void {
    if (this.released.delete(job.requestId)) {
      return;
    }
    this.decrementKey(job.question.key);
  }

  private broadcast(
    job: SolveJob,
    state: SolveBroadcast['state'],
    result?: SolveResult,
    error?: string,
  ): void {
    this.deps.broadcast(
      {
        target: 'content',
        type: 'solve:update',
        requestId: job.requestId,
        questionKey: job.question.key,
        state,
        result,
        error,
      },
      job.tabId,
    );
  }

  private pump(): void {
    while (this.active.size < MAX_CONCURRENT_SOLVES && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) {
        break;
      }
      this.active.set(job.requestId, job);
      void this.run(job);
    }
  }

  private async run(job: SolveJob): Promise<void> {
    try {
      const config = await this.deps.getConfig();
      if (!config) {
        this.broadcast(
          job,
          'error',
          undefined,
          'Требуется настройка. Войдите через ChatGPT или настройте API и выберите модель.',
        );
        return;
      }

      if (this.canceled.has(job.requestId)) {
        return;
      }

      this.broadcast(job, 'requesting');
      const result = await this.deps.runRequest(job.question, config, job.requestId);
      if (this.canceled.has(job.requestId)) {
        return;
      }

      await this.deps.setCached(job.question.key, result);
      if (this.canceled.has(job.requestId)) {
        return;
      }

      this.deps.broadcast(
        {
          target: 'content',
          type: 'solve:update',
          requestId: job.requestId,
          questionKey: job.question.key,
          state: 'done',
          result,
        },
        job.tabId,
      );
    } catch (error) {
      if (!this.canceled.has(job.requestId)) {
        this.broadcast(job, 'error', undefined, userMessage(error));
      }
    } finally {
      this.canceled.delete(job.requestId);
      this.releaseJobKey(job);
      this.active.delete(job.requestId);
      this.pump();
    }
  }
}
