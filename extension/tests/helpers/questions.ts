import type {
  ExtractedQuestion,
  QuestionImageRef,
  QuestionKind,
  QuestionOption,
  QuestionStem,
} from '../../src/shared/types';

interface QuestionOverrides {
  kind: QuestionKind;
  questionText?: string;
  options?: QuestionOption[];
  stems?: QuestionStem[];
  images?: QuestionImageRef[];
  incompleteContext?: boolean;
}

const DEFAULT_OPTIONS: QuestionOption[] = [
  { id: 'o1', text: 'Первый вариант', imageIds: [] },
  { id: 'o2', text: 'Второй вариант', imageIds: [] },
  { id: 'o3', text: 'Третий вариант', imageIds: [] },
];

const DEFAULT_STEMS: QuestionStem[] = [
  { id: 's1', text: 'Утверждение 1', imageIds: [] },
  { id: 's2', text: 'Утверждение 2', imageIds: [] },
];

export function makeQuestion(overrides: QuestionOverrides): ExtractedQuestion {
  return {
    key: 'test-key',
    kind: overrides.kind,
    site: 'http://127.0.0.1:8000',
    attemptId: '1',
    slotId: '1',
    pageIndex: 0,
    questionText: overrides.questionText ?? 'Текст тестового вопроса',
    questionHtml: '',
    options:
      overrides.options ??
      (overrides.kind.startsWith('multichoice') || overrides.kind === 'matching'
        ? DEFAULT_OPTIONS
        : []),
    stems: overrides.stems ?? (overrides.kind === 'matching' ? DEFAULT_STEMS : []),
    images: overrides.images ?? [],
    incompleteContext: overrides.incompleteContext ?? false,
    warnings: [],
    createdAt: 0,
  };
}

export function makeImage(overrides: Partial<QuestionImageRef> = {}): QuestionImageRef {
  return {
    id: 'img-1',
    role: 'question',
    mime: 'image/png',
    dataUrl: 'data:image/png;base64,AAAA',
    status: 'ok',
    ...overrides,
  };
}
