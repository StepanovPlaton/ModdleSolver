import type { QuestionKind } from './types';

export type SupportedKind = Exclude<QuestionKind, 'unknown'>;

export interface KindContract {
  kind: SupportedKind;
  label: string;
  rules: string[];
  schema: string;
}

export const CONTRACTS: Record<SupportedKind, KindContract> = {
  'multichoice-single': {
    kind: 'multichoice-single',
    label: 'один правильный вариант',
    rules: [
      'Выбери ровно один вариант и укажи его идентификатор в answer.optionId.',
      'Объясни, почему выбранный вариант верен; при необходимости кратко объясни, почему ключевые альтернативы не подходят.',
    ],
    schema:
      '{"type":"multichoice-single","explanation":"краткое объяснение","answer":{"optionId":"o2"}}',
  },
  'multichoice-multi': {
    kind: 'multichoice-multi',
    label: 'несколько правильных вариантов',
    rules: [
      'Выбери все верные варианты и перечисли их идентификаторы в answer.optionIds.',
      'Объясни, почему выбранные варианты верны и, если полезно, почему ключевые альтернативы не подходят.',
    ],
    schema:
      '{"type":"multichoice-multi","explanation":"краткое объяснение","answer":{"optionIds":["o1","o3"]}}',
  },
  truefalse: {
    kind: 'truefalse',
    label: 'верно или неверно',
    rules: [
      'Укажи логическое значение в answer.value: true — утверждение верно, false — неверно.',
      'Объясни, какое правило или факт подтверждает ответ.',
    ],
    schema: '{"type":"truefalse","explanation":"краткое объяснение","answer":{"value":true}}',
  },
  shortanswer: {
    kind: 'shortanswer',
    label: 'короткий ответ',
    rules: [
      'В answer.acceptedAnswers перечисли 1–3 допустимых кратких варианта ответа, основной — первым.',
      'В объяснении укажи правило, формулу или последовательность шагов.',
    ],
    schema:
      '{"type":"shortanswer","explanation":"краткое объяснение","answer":{"acceptedAnswers":["ответ"]}}',
  },
  numerical: {
    kind: 'numerical',
    label: 'числовой ответ',
    rules: [
      'В answer.value укажи только число (можно строкой, с точкой в качестве разделителя).',
      'В объяснении приведи формулу или шаги вычисления.',
    ],
    schema: '{"type":"numerical","explanation":"краткое объяснение","answer":{"value":"30"}}',
  },
  matching: {
    kind: 'matching',
    label: 'сопоставление',
    rules: [
      'Для каждого утверждения (stemId) укажи идентификатор подходящего варианта (optionId) в answer.pairs.',
      'Объясни принцип, по которому сопоставлены пары.',
    ],
    schema:
      '{"type":"matching","explanation":"краткое объяснение","answer":{"pairs":[{"stemId":"s1","optionId":"o1"}]}}',
  },
  essay: {
    kind: 'essay',
    label: 'эссе',
    rules: [
      'В answer.plan перечисли 2–5 пунктов плана ответа, в answer.theses — 2–5 ключевых тезисов.',
      'В объяснении обоснуй предложенный план и структуру ответа.',
    ],
    schema:
      '{"type":"essay","explanation":"краткое объяснение","answer":{"plan":["план 1","план 2"],"theses":["тезис 1","тезис 2"]}}',
  },
};

export function isSupportedKind(kind: QuestionKind): kind is SupportedKind {
  return kind !== 'unknown';
}

export function contractFor(kind: QuestionKind): KindContract | null {
  return isSupportedKind(kind) ? CONTRACTS[kind] : null;
}
