import type { Effort } from './effort';

export type QuestionKind =
  | 'multichoice-single'
  | 'multichoice-multi'
  | 'truefalse'
  | 'shortanswer'
  | 'numerical'
  | 'matching'
  | 'essay'
  | 'unknown';

export type ImageRole = 'question' | 'option' | 'stem';

export interface QuestionImageRef {
  id: string;
  role: ImageRole;
  ownerId?: string;
  fileName?: string;
  sourceUrl?: string;
  alt?: string;
  mime: string;
  dataUrl?: string;
  width?: number;
  height?: number;
  status: 'pending' | 'ok' | 'skipped' | 'failed';
  reason?: string;
}

export interface QuestionOption {
  id: string;
  text: string;
  imageIds: string[];
}

export interface QuestionStem {
  id: string;
  text: string;
  imageIds: string[];
}

export interface ExtractedQuestion {
  key: string;
  kind: QuestionKind;
  site: string;
  attemptId: string;
  slotId: string;
  pageIndex: number;
  questionText: string;
  questionHtml: string;
  options: QuestionOption[];
  stems: QuestionStem[];
  images: QuestionImageRef[];
  incompleteContext: boolean;
  warnings: string[];
  createdAt: number;
}

export interface ChatImagePart {
  type: 'image_url';
  image_url: { url: string };
}

export interface ChatTextPart {
  type: 'text';
  text: string;
}

export type ChatContentPart = ChatTextPart | ChatImagePart;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export type AnswerPayload =
  | { kind: 'multichoice-single'; optionId: string }
  | { kind: 'multichoice-multi'; optionIds: string[] }
  | { kind: 'truefalse'; value: boolean }
  | { kind: 'shortanswer'; acceptedAnswers: string[] }
  | { kind: 'numerical'; value: string }
  | { kind: 'matching'; pairs: Array<{ stemId: string; optionId: string }> }
  | { kind: 'essay'; plan: string[]; theses: string[] };

export interface ValidatedModelAnswer {
  kind: QuestionKind;
  explanation: string;
  answer: AnswerPayload;
}

export interface SolveResult extends ValidatedModelAnswer {
  model: string;
  effort?: Effort;
  createdAt: number;
  incompleteContext: boolean;
  warnings: string[];
}

export interface ApiConfig {
  effort?: Effort;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface AccountConfig {
  accountId: string;
  model: string;
  effort?: Effort;
}

export type SolverConfig = ApiConfig | AccountConfig;
