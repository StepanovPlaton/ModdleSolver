import { chatRequest, listModelsRequest } from '../shared/api-client';
import { DEFAULT_TIMEOUT_MS } from '../shared/constants';
import { ApiError } from '../shared/errors';
import type { WorkerInbound, WorkerResult } from '../shared/worker-protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
  postMessage: (value: WorkerResult) => void;
}

const scope = self as unknown as WorkerScope;
const controllers = new Map<string, AbortController>();

async function execute(message: Exclude<WorkerInbound, { type: 'cancel' }>): Promise<unknown> {
  const { config, id } = message;
  const controller = new AbortController();
  controllers.set(id, controller);
  const timeoutMs = config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);

  try {
    if (message.type === 'models') {
      return await listModelsRequest(config, controller.signal);
    }
    return await chatRequest(config, message.messages ?? [], controller.signal);
  } finally {
    clearTimeout(timer);
    controllers.delete(id);
  }
}

scope.onmessage = (event) => {
  const message = event.data;
  if (!message || typeof message !== 'object') {
    return;
  }

  if (message.type === 'cancel') {
    controllers.get(message.id)?.abort('canceled');
    return;
  }

  if (!message.id || !message.config) {
    return;
  }

  execute(message)
    .then((data) => {
      scope.postMessage({ id: message.id, ok: true, data });
    })
    .catch((error: unknown) => {
      if (error instanceof ApiError) {
        scope.postMessage({
          id: message.id,
          ok: false,
          error: { code: error.code, message: error.message, status: error.status },
        });
        return;
      }
      scope.postMessage({
        id: message.id,
        ok: false,
        error: {
          code: 'network',
          message: error instanceof Error ? error.message : 'Неизвестная ошибка',
        },
      });
    });
};
