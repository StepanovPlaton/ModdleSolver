import { DEFAULT_TIMEOUT_MS } from './constants';
import type { ModelOption } from './effort';
import type { AccountConfig, ChatMessage } from './types';

export interface Account {
  id: string;
  label: string;
  signedIn: boolean;
}

export type NativeRequest =
  | { type: 'accounts' }
  | { type: 'login' | 'logout' | 'models'; accountId: string }
  | ({ type: 'chat'; messages: ChatMessage[] } & AccountConfig);

export interface NativeReply {
  accounts?: Account[];
  accountId?: string;
  models?: ModelOption[];
  content?: string;
  warning?: string;
  error?: string;
  authorize?: string;
}

const active = new Map<string, () => void>();
const unavailable = 'Модуль входа недоступен. Запустите native\\install.cmd из папки расширения и разрешите подключение в настройках.';

export function requestNative(request: NativeRequest, requestId?: string): Promise<NativeReply> {
  return new Promise((resolve, reject) => {
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connectNative('org.moodle_solver.openai');
    } catch {
      reject(new Error(unavailable));
      return;
    }
    const timer = setTimeout(() => finish({ error: 'Истекло время ожидания ChatGPT.' }),
      request.type === 'login' ? 330_000 : DEFAULT_TIMEOUT_MS);
    let finished = false;
    function finish(reply: NativeReply): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (requestId) active.delete(requestId);
      port.disconnect();
      if (reply.error) reject(new Error(reply.error));
      else resolve(reply);
    }
    if (requestId) active.set(requestId, () => finish({ error: 'Запрос отменён.' }));
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish({ error: unavailable });
    });
    port.onMessage.addListener((reply: NativeReply) => {
      if (reply.authorize) {
        if (request.type !== 'login' || !reply.authorize.startsWith('https://auth.openai.com/api/accounts/authorize?')) {
          finish({ error: 'Некорректный адрес входа.' });
          return;
        }
        void chrome.tabs.create({ url: reply.authorize }).catch(() =>
          finish({ error: 'Не удалось открыть страницу входа OpenAI.' }));
        return;
      }
      finish(reply);
    });
    try {
      port.postMessage(request);
    } catch {
      finish({ error: unavailable });
    }
  });
}

export function cancelAccountRequest(requestId: string): boolean {
  const cancel = active.get(requestId);
  cancel?.();
  return Boolean(cancel);
}

export async function chatWithAccount(
  config: AccountConfig,
  messages: ChatMessage[],
  requestId: string,
): Promise<string> {
  const reply = await requestNative({ type: 'chat', ...config, messages }, requestId);
  if (!reply.content) throw new Error('В ответе ChatGPT нет текста.');
  return reply.content;
}
