import type { ExtractedQuestion, QuestionImageRef, SolveResult } from '../../shared/types';

export function stripImageMarkers(text: string): string {
  return text
    .replace(/\[img-\d+\]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function optionText(question: ExtractedQuestion, optionId: string): string {
  const option = question.options.find((item) => item.id === optionId);
  if (!option) {
    return `Вариант ${optionId}`;
  }
  return stripImageMarkers(option.text) || '[вариант с изображением]';
}

export function stemText(question: ExtractedQuestion, stemId: string): string {
  const stem = question.stems.find((item) => item.id === stemId);
  if (!stem) {
    return `Утверждение ${stemId}`;
  }
  return stripImageMarkers(stem.text) || '[утверждение с изображением]';
}

export function optionImages(question: ExtractedQuestion, optionId: string): QuestionImageRef[] {
  const option = question.options.find((item) => item.id === optionId);
  if (!option) {
    return [];
  }
  return option.imageIds
    .map((id) => question.images.find((image) => image.id === id))
    .filter((image): image is QuestionImageRef => Boolean(image?.dataUrl));
}

export function answerTitle(result: SolveResult): string {
  switch (result.answer.kind) {
    case 'multichoice-multi':
      return 'Рекомендованные варианты';
    case 'matching':
      return 'Рекомендованные соответствия';
    case 'essay':
      return 'План ответа';
    default:
      return 'Рекомендованный ответ';
  }
}




