import type { ChatMessage } from '../shared/types';
import { isEffort, type Effort, type ModelOption } from '../shared/effort';

export const resource = 'https://api.openai.com/v1';
export class DisplayError extends Error {}

export function responsesBody(model: string, messages: ChatMessage[], effort?: Effort) {
  const [system, ...rest] = messages;
  if (system?.role !== 'system' || typeof system.content !== 'string' || !rest.length || !model) {
    throw new DisplayError('Не хватает данных для запроса к ChatGPT.');
  }
  return {
    model, store: false, stream: true, instructions: system.content,
    ...(isEffort(effort) && { reasoning: { effort } }),
    input: rest.map(({ role, content }) => ({
      role,
      content: typeof content === 'string' ? content : content.map(part => {
        if (part.type === 'text') return { type: 'input_text', text: part.text };
        if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(part.image_url.url)) {
          throw new DisplayError('Изображение не поддерживается.');
        }
        return { type: 'input_image', image_url: part.image_url.url };
      }),
    })),
  };
}

export async function readResponse(response: Response): Promise<string> {
  let buffer = '';
  let text = '';
  if (!response.body) throw new DisplayError('Пустой ответ ChatGPT.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    buffer += chunk;
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    for (const event of events) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') continue;
      const item = JSON.parse(data);
      if (item.type === 'response.output_text.delta') text += item.delta;
      if (item.type === 'response.completed') {
        void reader.cancel().catch(() => undefined);
        if (!text) {
          for (const message of item.response?.output ?? []) {
            for (const part of message.content ?? []) {
              if (part.type === 'output_text') text += part.text;
            }
          }
        }
        if (text.trim()) return text;
        throw new DisplayError('В ответе ChatGPT нет текста.');
      }
      if (['error', 'response.failed', 'response.incomplete'].includes(item.type)) {
        throw new DisplayError('ChatGPT не завершил ответ. Проверьте модель и лимиты плана.');
      }
    }
  }
  throw new DisplayError('Соединение с ChatGPT прервано до завершения ответа.');
}

export async function openai(access: string, body?: ReturnType<typeof responsesBody>) {
  const response = await fetch(resource + (body ? '/responses' : '/models'), {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(body ? 165_000 : 20_000),
  });
  if (response.status === 401) throw new DisplayError('Войдите в ChatGPT заново в настройках.');
  if (response.status === 403) throw new DisplayError('Проверьте доступ к тарифу ChatGPT и выбранной модели.');
  if (response.status === 429) throw new DisplayError('Достигнут лимит ChatGPT. Проверьте использование в настройках ChatGPT.');
  if (!response.ok) throw new DisplayError('Ошибка OpenAI (' + response.status + '). Проверьте выбранную модель и повторите.');
  if (body) return { content: await readResponse(response) };

  const catalog = await response.json() as { models?: {
    visibility: string;
    slug: string;
    display_name: string;
    supported_reasoning_levels?: Array<string | { effort: string }>;
    default_reasoning_level?: string;
  }[] };
  const models = catalog.models?.filter(m => m.visibility === 'list' && m.slug)
    .map((m): ModelOption => {
      const levels = m.supported_reasoning_levels;
      const efforts = levels?.map(level => typeof level === 'string' ? level : level.effort).filter(isEffort);
      return {
        slug: m.slug, display_name: m.display_name || m.slug,
        ...(efforts && { efforts: [...new Set(efforts)] }),
        ...(isEffort(m.default_reasoning_level) && { defaultEffort: m.default_reasoning_level }),
      };
    }) ?? [];
  if (!models.length) throw new DisplayError('Для аккаунта нет доступных моделей ChatGPT.');
  return { models };
}
