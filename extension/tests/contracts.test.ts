import { describe, expect, it } from 'vitest';
import { CONTRACTS, contractFor, isSupportedKind } from '../src/shared/contracts';
import { parseAndValidate } from '../src/shared/validate';
import { makeQuestion } from './helpers/questions';

const KINDS = [
  'multichoice-single',
  'multichoice-multi',
  'truefalse',
  'shortanswer',
  'numerical',
  'matching',
  'essay',
] as const;

describe('contracts', () => {
  it('covers every supported question kind', () => {
    for (const kind of KINDS) {
      expect(isSupportedKind(kind)).toBe(true);
      const contract = contractFor(kind);
      expect(contract).not.toBeNull();
      expect(contract?.schema).toContain(`"type":"${kind}"`);
      expect(contract?.schema).toContain('explanation');
      expect(contract?.rules.length).toBeGreaterThan(0);
    }
    expect(Object.keys(CONTRACTS)).toHaveLength(KINDS.length);
  });

  it('returns null for unknown kinds', () => {
    expect(isSupportedKind('unknown')).toBe(false);
    expect(contractFor('unknown')).toBeNull();
  });

  it('each contract schema parses and validates a matching sample', () => {
    const samples: Record<(typeof KINDS)[number], unknown> = {
      'multichoice-single': { optionId: 'o1' },
      'multichoice-multi': { optionIds: ['o1', 'o2'] },
      truefalse: { value: true },
      shortanswer: { acceptedAnswers: ['Ответ'] },
      numerical: { value: '42' },
      matching: {
        pairs: [
          { stemId: 's1', optionId: 'o1' },
          { stemId: 's2', optionId: 'o2' },
        ],
      },
      essay: { plan: ['Пункт'], theses: ['Тезис'] },
    };

    for (const kind of KINDS) {
      const question = makeQuestion({ kind });
      const payload = {
        type: kind,
        explanation:
          'Первое предложение объясняет правило. Второе предложение показывает шаг. Третье предложение подтверждает вывод.',
        answer: samples[kind],
      };
      const parsed = parseAndValidate(JSON.stringify(payload), question);
      expect(parsed.ok, kind).toBe(true);
    }
  });
});
