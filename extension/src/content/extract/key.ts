import type { ExtractedQuestion } from '../../shared/types';

function hash32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Stable non-cryptographic hash used for question and option identity. */
export function hashString(input: string): string {
  const parts = [
    hash32(input, 2166136261),
    hash32(input, 0x9e3779b9),
    hash32(input, 0x85ebca6b),
  ];
  return parts.map((part) => part.toString(16).padStart(8, '0')).join('');
}

export interface QuestionKeyInput {
  site: string;
  attemptId: string;
  slotId: string;
  kind: string;
  questionText: string;
  options: Array<{ id: string; text: string; imageIds: string[] }>;
  stems: Array<{ id: string; text: string; imageIds: string[] }>;
  images: Array<{ role: string; ownerId?: string; sourceUrl?: string; dataUrl?: string }>;
}

export function computeQuestionKey(input: QuestionKeyInput): string {
  const options = [...input.options]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((option) => `${option.id}=${option.text}`);
  const stems = [...input.stems]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((stem) => `${stem.id}=${stem.text}`);
  const images = [...input.images]
    .map((image) => `${image.role}|${image.ownerId ?? ''}|${image.sourceUrl ?? image.dataUrl ?? ''}`)
    .sort();

  const material = [
    input.site,
    input.attemptId,
    input.slotId,
    input.kind,
    input.questionText,
    ...options,
    ...stems,
    ...images,
  ].join('\u241f');

  return `${input.site}|${input.attemptId}|${input.slotId}|${hashString(material)}`;
}

export function computeQuestionKeyFromQuestion(question: ExtractedQuestion): string {
  return computeQuestionKey(question);
}
