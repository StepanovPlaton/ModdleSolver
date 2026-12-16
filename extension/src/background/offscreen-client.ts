import { OFFSCREEN_DOCUMENT_PATH } from '../shared/constants';
import type { ApiErrorCode } from '../shared/errors';
import { ApiError } from '../shared/errors';
import type { OffscreenResult } from '../shared/messaging';
import type { ApiConfig, ChatMessage } from '../shared/types';

let creatingOffscreen: Promise<void> | null = null;

export async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) {
    return;
  }
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: ['WORKERS'],
        justification: 'Выполнение длительных запросов к API вне service worker.',
      })
      .catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        if (!text.includes('single offscreen')) {
          throw error;
        }
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

export async function callOffscreen<T>(
  type: 'api:models' | 'api:chat',
  config: ApiConfig,
  messages?: ChatMessage[],
  requestId?: string,
): Promise<T> {
  await ensureOffscreen();
  const id = requestId ?? crypto.randomUUID();
  const response = (await chrome.runtime.sendMessage({
    target: 'offscreen',
    type,
    requestId: id,
    config,
    messages,
  })) as OffscreenResult | undefined;

  if (!response) {
    throw new ApiError('network', 'Нет ответа от offscreen-документа.');
  }
  if (!response.ok) {
    throw new ApiError(
      response.error.code as ApiErrorCode,
      response.error.message,
      response.error.status,
    );
  }
  return response.data as T;
}

export async function cancelOffscreen(requestId: string): Promise<void> {
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'api:cancel', requestId });
  } catch {
    // Offscreen document may already be gone.
  }
}
