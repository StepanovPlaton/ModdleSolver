import type { KindContract } from './contracts';
import { contractFor } from './contracts';
import { ApiError } from './errors';
import type { ChatContentPart, ChatMessage, ExtractedQuestion, QuestionImageRef } from './types';

const ROLE_LABELS: Record<QuestionImageRef['role'], string> = {
  question: 'текст вопроса',
  option: 'вариант ответа',
  stem: 'утверждение',
};

function imageOwner(question: ExtractedQuestion, image: QuestionImageRef): string {
  if (image.role === 'question') {
    return ROLE_LABELS.question;
  }
  const ownerId = image.ownerId;
  if (!ownerId) {
    return ROLE_LABELS[image.role];
  }
  if (image.role === 'option') {
    const option = question.options.find((item) => item.id === ownerId);
    return `вариант ${ownerId}${option?.text ? ` (${option.text})` : ''}`;
  }
  const stem = question.stems.find((item) => item.id === ownerId);
  return `утверждение ${ownerId}${stem?.text ? ` (${stem.text})` : ''}`;
}

export function buildSystemPrompt(contract: KindContract): string {
  return [
    'Ты — учебный помощник внутри теста Moodle. Твоя задача — помочь студенту понять решение, а не просто выдать ответ.',
    'Правила:',
    '- Отвечай на языке вопроса.',
    '- Объяснение должно быть подробным, но без воды: 3–5 предложений. Разбери суть решения по шагам, не пересказывай условие и не добавляй вводных фраз и вежливых формул.',
    '- Объяснение — обязательная часть ответа, оно не может быть пустым или состоять из одного предложения.',
    '- В поле explanation не используй внутренние идентификаторы вариантов и утверждений (например, o72b511dd или s1a2b3c4). Называй варианты по их тексту, чтобы объяснение было понятно человеку.',
    '- Опирайся только на текст вопроса и переданные изображения. Не выдумывай данные.',
    '- Используй только идентификаторы вариантов и утверждений, которые даны в вопросе.',
    `- Тип вопроса: ${contract.label}.`,
    ...contract.rules.map((rule) => `- ${rule}`),
    `- Верни ТОЛЬКО валидный JSON без markdown, без пояснений вокруг JSON. Схема: ${contract.schema}`,
    '- Если данных недостаточно (например, изображение недоступно), укажи это в объяснении и дай наиболее обоснованный ответ.',
  ].join('\n');
}

function renderQuestionText(question: ExtractedQuestion): string {
  const lines: string[] = [];
  lines.push(`Тип: ${question.kind}`);
  lines.push('Текст вопроса:');
  lines.push(question.questionText.trim() || '[текст недоступен]');

  if (question.options.length) {
    lines.push('');
    lines.push('Варианты ответа:');
    for (const option of question.options) {
      lines.push(`${option.id}: ${option.text.trim() || '[вариант без текста]'}`);
    }
  }

  if (question.stems.length) {
    lines.push('');
    lines.push('Утверждения для сопоставления:');
    for (const stem of question.stems) {
      lines.push(`${stem.id}: ${stem.text.trim() || '[утверждение без текста]'}`);
    }
  }

  const images = question.images.filter((image) => image.status === 'ok' && image.dataUrl);
  if (images.length) {
    lines.push('');
    lines.push('Изображения (передаются отдельными частями в указанном порядке):');
    images.forEach((image, index) => {
      const alt = image.alt ? `; alt: "${image.alt}"` : '';
      lines.push(`${index + 1}. ${image.id} — ${imageOwner(question, image)}${alt}`);
    });
  }

  if (question.incompleteContext) {
    lines.push('');
    lines.push('Внимание: контекст неполный — часть изображений недоступна или не загружена.');
  }

  if (question.kind === 'essay') {
    lines.push('');
    lines.push('Нужен план ответа и ключевые тезисы, без полного сочинения.');
  }

  return lines.join('\n');
}

export function buildSolveMessages(question: ExtractedQuestion): ChatMessage[] {
  const contract = contractFor(question.kind);
  if (!contract) {
    throw new ApiError('unsupported', `Тип вопроса "${question.kind}" не поддерживается.`);
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(contract) },
  ];

  const images = question.images.filter((image) => image.status === 'ok' && image.dataUrl);
  const text = renderQuestionText(question);

  if (images.length === 0) {
    messages.push({ role: 'user', content: text });
    return messages;
  }

  const parts: ChatContentPart[] = [{ type: 'text', text }];
  for (const image of images) {
    const alt = image.alt ? `, alt: "${image.alt}"` : '';
    parts.push({ type: 'text', text: `Изображение ${image.id} (${imageOwner(question, image)}${alt}):` });
    parts.push({ type: 'image_url', image_url: { url: image.dataUrl as string } });
  }
  messages.push({ role: 'user', content: parts });
  return messages;
}

export function buildRepairMessages(
  baseMessages: ChatMessage[],
  rawResponse: string,
  issues: string[],
): ChatMessage[] {
  const issueList = issues.map((issue) => `- ${issue}`).join('\n');
  return [
    ...baseMessages,
    { role: 'assistant', content: rawResponse.slice(0, 6_000) },
    {
      role: 'user',
      content: [
        'Предыдущий ответ не прошёл проверку.',
        'Проблемы:',
        issueList || '- ответ не соответствует схеме',
        'Исправь ответ и верни ТОЛЬКО валидный JSON по схеме. Не добавляй markdown и пояснения вокруг JSON.',
      ].join('\n'),
    },
  ];
}
