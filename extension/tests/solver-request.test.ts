import { describe, expect, it, vi } from 'vitest';
import { runQuestionRequest } from '../src/background/solver-request';
import { ModelValidationError } from '../src/shared/errors';
import type { SolverConfig, ChatMessage } from '../src/shared/types';
import { makeQuestion } from './helpers/questions';

const config: SolverConfig = {
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'key',
  model: 'vision-model',
  timeoutMs: 1000,
};

const valid = JSON.stringify({
  type: 'multichoice-single',
  explanation:
    'Правило объясняет выбор варианта. Второй шаг подтверждает вычисление. Вывод совпадает с одним из ответов.',
  answer: { optionId: 'o2' },
});

const invalid = JSON.stringify({
  type: 'multichoice-single',
  explanation: '',
  answer: { optionId: 'o99' },
});

describe('runQuestionRequest', () => {
  it('returns a validated result with model metadata', async () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    question.incompleteContext = true;
    question.warnings = ['часть изображений недоступна'];
    const chat = vi.fn(async () => valid);

    const result = await runQuestionRequest(question, config, 'r1', chat);

    expect(chat).toHaveBeenCalledTimes(1);
    expect(result.model).toBe('vision-model');
    expect(result.incompleteContext).toBe(true);
    expect(result.warnings).toEqual(['часть изображений недоступна']);
    expect(result.answer).toEqual({ kind: 'multichoice-single', optionId: 'o2' });
  });

  it('repairs an invalid response exactly once', async () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const chat = vi
      .fn<(config: SolverConfig, messages: ChatMessage[], requestId: string) => Promise<string>>()
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(valid);

    const result = await runQuestionRequest(question, config, 'r1', chat);
    expect(chat).toHaveBeenCalledTimes(2);
    const repairMessages = chat.mock.calls[1]?.[1] ?? [];
    expect(repairMessages.at(-1)?.role).toBe('user');
    expect(String(repairMessages.at(-1)?.content)).toContain('explanation');
    expect(result.answer).toEqual({ kind: 'multichoice-single', optionId: 'o2' });
  });

  it('fails after a failed repair', async () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const chat = vi.fn(async () => invalid);

    await expect(runQuestionRequest(question, config, 'r1', chat)).rejects.toBeInstanceOf(
      ModelValidationError,
    );
    expect(chat).toHaveBeenCalledTimes(2);
  });
});
