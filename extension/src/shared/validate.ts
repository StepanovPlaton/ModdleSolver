import {
  MAX_ESSAY_POINTS,
  MAX_EXPLANATION_LENGTH,
  MAX_SHORT_ANSWERS,
  MIN_EXPLANATION_LENGTH,
  MIN_EXPLANATION_SENTENCES,
} from './constants';
import { contractFor } from './contracts';
import type {
  AnswerPayload,
  ExtractedQuestion,
  ValidatedModelAnswer,
} from './types';

export type ValidationResult =
  | { ok: true; value: ValidatedModelAnswer }
  | { ok: false; issues: string[]; raw: string };

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizeExplanation(value: unknown, issues: string[]): string {
  if (!nonEmptyString(value)) {
    issues.push('Поле explanation отсутствует или пустое.');
    return '';
  }
  const explanation = value.replace(/\s+/g, ' ').trim();
  if (explanation.length < MIN_EXPLANATION_LENGTH) {
    issues.push('Объяснение слишком короткое.');
  }
  const sentences = explanation.match(/[.!?…]+(?=\s|$)/g)?.length ?? 0;
  if (sentences < MIN_EXPLANATION_SENTENCES) {
    issues.push(`Объяснение должно содержать ${MIN_EXPLANATION_SENTENCES}–5 предложений.`);
  }
  if (explanation.length > MAX_EXPLANATION_LENGTH) {
    issues.push('Объяснение слишком длинное.');
  }
  return explanation;
}

function parseJson(raw: string): { ok: true; value: unknown } | { ok: false; issues: string[] } {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { ok: false, issues: ['Ответ модели пустой.'] };
  }

  const candidates: string[] = [trimmed];
  const fence = trimmed.match(/^```[a-zA-Z0-9_-]*\s*([\s\S]*?)\s*```$/);
  if (fence && fence[1]) {
    candidates.push(fence[1].trim());
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    candidates.push(trimmed.slice(first, last + 1));
  }

  for (const candidate of candidates) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      // Try the next candidate.
    }
  }
  return { ok: false, issues: ['Не удалось разобрать JSON из ответа модели.'] };
}

function validateOptionId(
  value: unknown,
  optionIds: Set<string>,
  issues: string[],
  field: string,
): string {
  if (!nonEmptyString(value)) {
    issues.push(`Поле ${field} отсутствует или пустое.`);
    return '';
  }
  const id = value.trim();
  if (!optionIds.has(id)) {
    issues.push(`Неизвестный идентификатор варианта: ${id}.`);
  }
  return id;
}

function validateAnswer(
  question: ExtractedQuestion,
  root: JsonRecord,
  issues: string[],
): AnswerPayload {
  const answer = root.answer;
  if (!isRecord(answer)) {
    issues.push('Поле answer отсутствует или имеет неверный формат.');
    return { kind: 'essay', plan: [], theses: [] };
  }

  const optionIds = new Set(question.options.map((option) => option.id));
  const stemIds = new Set(question.stems.map((stem) => stem.id));

  switch (question.kind) {
    case 'multichoice-single': {
      const optionId = validateOptionId(answer.optionId, optionIds, issues, 'answer.optionId');
      return { kind: 'multichoice-single', optionId };
    }
    case 'multichoice-multi': {
      const rawIds = answer.optionIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        issues.push('Поле answer.optionIds должно быть непустым массивом.');
        return { kind: 'multichoice-multi', optionIds: [] };
      }
      const ids: string[] = [];
      for (const rawId of rawIds) {
        const id = validateOptionId(rawId, optionIds, issues, 'answer.optionIds');
        if (id) {
          ids.push(id);
        }
      }
      if (new Set(ids).size !== ids.length) {
        issues.push('В answer.optionIds есть повторяющиеся идентификаторы.');
      }
      return { kind: 'multichoice-multi', optionIds: ids };
    }
    case 'truefalse': {
      let value = answer.value;
      if (value === 'true' || value === 'false') {
        value = value === 'true';
      }
      if (typeof value !== 'boolean') {
        issues.push('Поле answer.value должно быть true или false.');
        return { kind: 'truefalse', value: false };
      }
      return { kind: 'truefalse', value };
    }
    case 'shortanswer': {
      if (!Array.isArray(answer.acceptedAnswers)) {
        issues.push('Поле answer.acceptedAnswers должно быть массивом.');
        return { kind: 'shortanswer', acceptedAnswers: [] };
      }
      const values: string[] = [];
      for (const rawValue of answer.acceptedAnswers) {
        if (!nonEmptyString(rawValue)) {
          issues.push('Значения в answer.acceptedAnswers не должны быть пустыми.');
          continue;
        }
        const trimmed = rawValue.trim();
        if (!values.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) {
          values.push(trimmed);
        }
      }
      if (values.length === 0) {
        issues.push('Нужен хотя бы один допустимый короткий ответ.');
      }
      if (values.length > MAX_SHORT_ANSWERS) {
        issues.push(`Слишком много вариантов короткого ответа (максимум ${MAX_SHORT_ANSWERS}).`);
      }
      return { kind: 'shortanswer', acceptedAnswers: values };
    }
    case 'numerical': {
      let rawValue = answer.value;
      if (typeof rawValue === 'number') {
        rawValue = String(rawValue);
      }
      if (typeof rawValue !== 'string' || !rawValue.trim()) {
        issues.push('Поле answer.value должно содержать число.');
        return { kind: 'numerical', value: '' };
      }
      const normalized = rawValue.trim().replace(/\s+/g, '').replace(',', '.');
      const number = Number(normalized);
      if (!Number.isFinite(number)) {
        issues.push('answer.value не является числом.');
      }
      return { kind: 'numerical', value: normalized };
    }
    case 'matching': {
      if (!Array.isArray(answer.pairs) || answer.pairs.length === 0) {
        issues.push('Поле answer.pairs должно быть непустым массивом.');
        return { kind: 'matching', pairs: [] };
      }
      const pairs: Array<{ stemId: string; optionId: string }> = [];
      const usedStems = new Set<string>();
      for (const rawPair of answer.pairs) {
        if (!isRecord(rawPair)) {
          issues.push('Элемент answer.pairs имеет неверный формат.');
          continue;
        }
        if (!nonEmptyString(rawPair.stemId) || !stemIds.has(rawPair.stemId.trim())) {
          issues.push(`Неизвестный идентификатор утверждения: ${String(rawPair.stemId)}.`);
          continue;
        }
        const stemId = rawPair.stemId.trim();
        const optionId = validateOptionId(rawPair.optionId, optionIds, issues, 'answer.pairs.optionId');
        if (usedStems.has(stemId)) {
          issues.push(`Утверждение ${stemId} встречается несколько раз.`);
        }
        usedStems.add(stemId);
        pairs.push({ stemId, optionId });
      }
      for (const stemId of stemIds) {
        if (!usedStems.has(stemId)) {
          issues.push(`Для утверждения ${stemId} не указано соответствие.`);
        }
      }
      return { kind: 'matching', pairs };
    }
    case 'essay': {
      const plan = readPoints(answer.plan, 'answer.plan', issues);
      const theses = readPoints(answer.theses, 'answer.theses', issues);
      return { kind: 'essay', plan, theses };
    }
    default: {
      issues.push('Тип вопроса не поддерживается.');
      return { kind: 'essay', plan: [], theses: [] };
    }
  }
}

function readPoints(value: unknown, field: string, issues: string[]): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push(`Поле ${field} должно быть непустым массивом.`);
    return [];
  }
  const points: string[] = [];
  for (const rawPoint of value) {
    if (!nonEmptyString(rawPoint)) {
      issues.push(`Элементы ${field} не должны быть пустыми.`);
      continue;
    }
    points.push(rawPoint.trim());
  }
  if (points.length > MAX_ESSAY_POINTS) {
    issues.push(`Слишком много пунктов в ${field} (максимум ${MAX_ESSAY_POINTS}).`);
  }
  return points;
}

/**
 * Parses and validates a raw model response against the question contract.
 * Never throws; returns validation issues for a repair request.
 */
export function parseAndValidate(raw: string, question: ExtractedQuestion): ValidationResult {
  const contract = contractFor(question.kind);
  if (!contract) {
    return { ok: false, issues: ['Тип вопроса не поддерживается.'], raw };
  }

  const parsed = parseJson(raw);
  if (!parsed.ok) {
    return { ok: false, issues: parsed.issues, raw };
  }
  if (!isRecord(parsed.value)) {
    return { ok: false, issues: ['Ответ модели должен быть JSON-объектом.'], raw };
  }

  const issues: string[] = [];
  const root = parsed.value;

  if (root.type !== question.kind) {
    issues.push(`Поле type должно быть "${question.kind}".`);
  }

  const explanation = normalizeExplanation(root.explanation, issues);
  const referencedId = [...question.options, ...question.stems]
    .map((item) => item.id)
    .find((id) => explanation.includes(id));
  if (referencedId) {
    issues.push(
      'В объяснении используются внутренние идентификаторы вариантов. Назовите варианты по их тексту.',
    );
  }
  const answer = validateAnswer(question, root, issues);

  if (issues.length > 0) {
    return { ok: false, issues, raw };
  }

  return {
    ok: true,
    value: { kind: question.kind, explanation, answer },
  };
}

export function isAnswerComplete(question: ExtractedQuestion, answer: AnswerPayload): boolean {
  switch (answer.kind) {
    case 'multichoice-single':
      return Boolean(answer.optionId) && question.options.some((o) => o.id === answer.optionId);
    case 'multichoice-multi':
      return answer.optionIds.length > 0 &&
        answer.optionIds.every((id) => question.options.some((o) => o.id === id));
    case 'truefalse':
      return typeof answer.value === 'boolean';
    case 'shortanswer':
      return answer.acceptedAnswers.length > 0;
    case 'numerical':
      return answer.value.length > 0 && Number.isFinite(Number(answer.value));
    case 'matching':
      return answer.pairs.length === question.stems.length &&
        answer.pairs.every((pair) => question.stems.some((stem) => stem.id === pair.stemId));
    case 'essay':
      return answer.plan.length > 0 && answer.theses.length > 0;
  }
}
