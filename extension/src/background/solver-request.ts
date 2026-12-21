import { ModelValidationError } from '../shared/errors';
import { buildRepairMessages, buildSolveMessages } from '../shared/prompts';
import type { SolverConfig, ChatMessage, ExtractedQuestion, SolveResult } from '../shared/types';
import { parseAndValidate } from '../shared/validate';

export interface SolverChat {
  (config: SolverConfig, messages: ChatMessage[], requestId: string): Promise<string>;
}

export async function runQuestionRequest(
  question: ExtractedQuestion,
  config: SolverConfig,
  requestId: string,
  chat: SolverChat,
): Promise<SolveResult> {
  const messages = buildSolveMessages(question);
  const raw = await chat(config, messages, requestId);
  let validated = parseAndValidate(raw, question);

  if (!validated.ok) {
    const repairMessages = buildRepairMessages(messages, raw, validated.issues);
    const repaired = await chat(config, repairMessages, requestId);
    validated = parseAndValidate(repaired, question);
    if (!validated.ok) {
      throw new ModelValidationError(validated.issues, repaired);
    }
  }

  return {
    ...validated.value,
    model: config.model,
    effort: config.effort,
    createdAt: Date.now(),
    incompleteContext: question.incompleteContext,
    warnings: [...question.warnings],
  };
}
