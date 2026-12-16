import type { OffscreenApiRequest, OffscreenResult } from '../shared/messaging';
import { isOffscreenRequest } from '../shared/messaging';
import type { WorkerResult } from '../shared/worker-protocol';
import ApiWorker from './api-worker?worker';

const worker = new ApiWorker();
const pending = new Map<string, (result: OffscreenResult) => void>();

worker.onmessage = (event: MessageEvent<WorkerResult>) => {
  const message = event.data;
  const resolve = pending.get(message.id);
  if (!resolve) {
    return;
  }
  pending.delete(message.id);
  if (message.ok) {
    resolve({ ok: true, data: message.data });
  } else {
    resolve({
      ok: false,
      error: message.error ?? { code: 'network', message: 'Неизвестная ошибка' },
    });
  }
};

function handleApiRequest(request: OffscreenApiRequest): Promise<OffscreenResult> {
  return new Promise<OffscreenResult>((resolve) => {
    pending.set(request.requestId, resolve);
    worker.postMessage({
      type: request.type === 'api:models' ? 'models' : 'chat',
      id: request.requestId,
      config: request.config,
      messages: request.messages,
    });
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isOffscreenRequest(message)) {
    return false;
  }

  if (message.type === 'api:cancel') {
    worker.postMessage({ type: 'cancel', id: message.requestId });
    sendResponse({ ok: true });
    return false;
  }

  handleApiRequest(message).then(sendResponse);
  return true;
});
