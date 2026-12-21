import type { ApiErrorCode } from './errors';
import { ApiError, extractProviderMessage } from './errors';
import type { ApiConfig, ChatMessage } from './types';
import { joinApiPath } from './url';

function classifyStatus(status: number): ApiErrorCode {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'bad_request';
}

function abortError(signal: AbortSignal | null | undefined): ApiError {
  if (signal?.reason === 'canceled') {
    return new ApiError('canceled', 'Запрос отменён.');
  }
  return new ApiError('timeout', 'Превышено время ожидания ответа API.');
}

export async function requestJson(
  url: string,
  config: ApiConfig,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted) {
      throw abortError(init.signal);
    }
    const detail = error instanceof Error ? error.message : 'network error';
    throw new ApiError('network', `Сетевая ошибка: ${detail}`);
  }

  const bodyText = await response.text();
  if (!response.ok) {
    const detail = extractProviderMessage(bodyText, config.apiKey);
    throw new ApiError(classifyStatus(response.status), detail ?? `HTTP ${response.status}`, response.status);
  }

  try {
    return JSON.parse(bodyText) as unknown;
  } catch {
    throw new ApiError('invalid_response', 'Провайдер вернул не JSON.');
  }
}

function authHeaders(config: ApiConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${config.apiKey}`,
    Accept: 'application/json',
  };
}

export async function listModelsRequest(
  config: ApiConfig,
  signal?: AbortSignal,
): Promise<string[]> {
  const payload = await requestJson(joinApiPath(config.baseUrl, '/models'), config, {
    method: 'GET',
    headers: authHeaders(config),
    signal,
  });

  const record = payload as { data?: unknown };
  const data = Array.isArray(record.data) ? record.data : [];
  const models = data
    .map((item) => {
      if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
        return (item as { id: string }).id;
      }
      return '';
    })
    .filter(Boolean);
  return Array.from(new Set(models)).sort((a, b) => a.localeCompare(b));
}

export function extractChatContent(payload: unknown): string {
  const record = payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = record.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) {
    return content;
  }
  if (Array.isArray(content)) {
    const text = content
      .map((part) =>
        part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text
          : '',
      )
      .join('\n')
      .trim();
    if (text) {
      return text;
    }
  }
  throw new ApiError('invalid_response', 'В ответе модели нет текста.');
}

export async function chatRequest(
  config: ApiConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  if (!messages.length) {
    throw new ApiError('bad_request', 'Нет сообщений для модели.');
  }
  if (!config.model) {
    throw new ApiError('bad_request', 'Модель не выбрана.');
  }

  const payload = await requestJson(joinApiPath(config.baseUrl, '/chat/completions'), config, {
    method: 'POST',
    headers: {
      ...authHeaders(config),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      ...(config.effort && { reasoning_effort: config.effort }),
      ...(!config.effort && !/^(?:gpt-[56]|o[134](?:-|$))/i.test(config.model) && { temperature: 0.2 }),
      stream: false,
    }),
    signal,
  });
  return extractChatContent(payload);
}
