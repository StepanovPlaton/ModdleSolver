import { describe, expect, it } from 'vitest';
import { isAnswerComplete, parseAndValidate } from '../src/shared/validate';
import { makeQuestion } from './helpers/questions';

const EXPLANATION =
  'Первое предложение объясняет правило. Второе предложение показывает шаг решения. Третье предложение подтверждает вывод.';

describe('parseAndValidate', () => {
  it('accepts a valid single choice answer', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'multichoice-single',
        explanation: EXPLANATION,
        answer: { optionId: 'o2' },
      }),
      question,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.answer).toEqual({ kind: 'multichoice-single', optionId: 'o2' });
      expect(result.value.explanation).toBe(EXPLANATION);
      expect(isAnswerComplete(question, result.value.answer)).toBe(true);
    }
  });

  it('accepts a valid multiple choice answer', () => {
    const question = makeQuestion({ kind: 'multichoice-multi' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'multichoice-multi',
        explanation: EXPLANATION,
        answer: { optionIds: ['o1', 'o3'] },
      }),
      question,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.answer).toEqual({
        kind: 'multichoice-multi',
        optionIds: ['o1', 'o3'],
      });
    }
  });

  it('accepts true/false boolean and string values', () => {
    const question = makeQuestion({ kind: 'truefalse' });
    for (const value of [true, 'true', false, 'false']) {
      const result = parseAndValidate(
        JSON.stringify({ type: 'truefalse', explanation: EXPLANATION, answer: { value } }),
        question,
      );
      expect(result.ok).toBe(true);
    }
  });

  it('deduplicates short answers case-insensitively', () => {
    const question = makeQuestion({ kind: 'shortanswer' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'shortanswer',
        explanation: EXPLANATION,
        answer: { acceptedAnswers: ['Париж', 'париж', 'Paris'] },
      }),
      question,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.answer).toEqual({
        kind: 'shortanswer',
        acceptedAnswers: ['Париж', 'Paris'],
      });
    }
  });

  it('normalizes numeric values with a comma', () => {
    const question = makeQuestion({ kind: 'numerical' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'numerical',
        explanation: EXPLANATION,
        answer: { value: '30,5' },
      }),
      question,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.answer).toEqual({ kind: 'numerical', value: '30.5' });
    }
  });

  it('accepts a complete matching answer', () => {
    const question = makeQuestion({ kind: 'matching' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'matching',
        explanation: EXPLANATION,
        answer: {
          pairs: [
            { stemId: 's1', optionId: 'o2' },
            { stemId: 's2', optionId: 'o1' },
          ],
        },
      }),
      question,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(isAnswerComplete(question, result.value.answer)).toBe(true);
    }
  });

  it('accepts an essay plan', () => {
    const question = makeQuestion({ kind: 'essay' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'essay',
        explanation: EXPLANATION,
        answer: { plan: ['Шаг 1', 'Шаг 2'], theses: ['Тезис 1', 'Тезис 2'] },
      }),
      question,
    );
    expect(result.ok).toBe(true);
  });

  it('extracts JSON from code fences and surrounding prose', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const payload = JSON.stringify({
      type: 'multichoice-single',
      explanation: EXPLANATION,
      answer: { optionId: 'o1' },
    });
    const fenced = `\`\`\`json\n${payload}\n\`\`\``;
    const prose = `Вот ответ:\n${payload}\nГотово.`;
    expect(parseAndValidate(fenced, question).ok).toBe(true);
    expect(parseAndValidate(prose, question).ok).toBe(true);
  });

  it('rejects an empty explanation', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'multichoice-single',
        explanation: '   ',
        answer: { optionId: 'o1' },
      }),
      question,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.join(' ')).toContain('explanation');
    }
  });

  it('rejects an explanation with fewer than three sentences', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'multichoice-single',
        explanation: 'Всего одно предложение.',
        answer: { optionId: 'o1' },
      }),
      question,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.join(' ')).toContain('3–5');
    }
  });

  it('rejects internal option ids inside the explanation', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'multichoice-single',
        explanation:
          'Правильный вариант o2 подходит по условию. Остальные варианты неверны. Поэтому выбираем второй вариант.',
        answer: { optionId: 'o2' },
      }),
      question,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.join(' ')).toContain('идентификаторы');
    }
  });

  it('rejects a wrong type and unknown option ids', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'truefalse',
        explanation: EXPLANATION,
        answer: { optionId: 'o99' },
      }),
      question,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.join(' ')).toContain('type');
      expect(result.issues.join(' ')).toContain('o99');
    }
  });

  it('rejects an incomplete matching answer', () => {
    const question = makeQuestion({ kind: 'matching' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'matching',
        explanation: EXPLANATION,
        answer: { pairs: [{ stemId: 's1', optionId: 'o1' }] },
      }),
      question,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.join(' ')).toContain('s2');
    }
  });

  it('rejects a non-numeric numerical answer', () => {
    const question = makeQuestion({ kind: 'numerical' });
    const result = parseAndValidate(
      JSON.stringify({
        type: 'numerical',
        explanation: EXPLANATION,
        answer: { value: 'около тридцати' },
      }),
      question,
    );
    expect(result.ok).toBe(false);
  });

  it('rejects invalid JSON and unsupported question kinds', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const invalid = parseAndValidate('не json', question);
    expect(invalid.ok).toBe(false);

    const unsupported = parseAndValidate('{}', makeQuestion({ kind: 'unknown' }));
    expect(unsupported.ok).toBe(false);
  });
});
