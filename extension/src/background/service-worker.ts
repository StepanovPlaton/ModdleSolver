import { STORAGE_KEY_SETTINGS } from '../shared/constants';
import { chatWithAccount, cancelAccountRequest } from '../shared/chatgpt';
import { userMessage } from '../shared/errors';
import { isBackgroundRequest, type BackgroundRequest } from '../shared/messaging';
import { hasApiKey, loadSettings, selectedModel } from '../shared/settings';
import type { ChatMessage } from '../shared/types';
import { clearCachedResult, getCachedResult, setCachedResult } from './cache';
import { getSolverConfig, resolveConfig } from './config';
import { syncContentScripts } from './content-scripts';
import { callOffscreen, cancelOffscreen } from './offscreen-client';
import { SolveQueue } from './solver';
import { runQuestionRequest } from './solver-request';

const solverQueue = new SolveQueue({
  getConfig: getSolverConfig,
  runRequest: (question, config, requestId) =>
    runQuestionRequest(question, config, requestId, (currentConfig, messages, id) =>
      'accountId' in currentConfig
        ? chatWithAccount(currentConfig, messages, id)
        : callOffscreen<string>('api:chat', currentConfig, messages, id),
    ),
  getCached: async key => {
    const cached = await getCachedResult(key);
    if (!cached) return null;
    const { model, effort } = selectedModel(await loadSettings());
    return cached.model === model && cached.effort === effort ? cached : null;
  },
  setCached: setCachedResult,
  clearCached: clearCachedResult,
  cancelRequest: (requestId) => {
    if (!cancelAccountRequest(requestId)) void cancelOffscreen(requestId);
  },
  broadcast: (update, tabId) => {
    if (typeof tabId === 'number') {
      void chrome.tabs.sendMessage(tabId, update).catch(() => undefined);
      return;
    }
    void chrome.runtime.sendMessage(update).catch(() => undefined);
  },
});

async function handleBackgroundRequest(
  message: BackgroundRequest,
  tabId?: number,
): Promise<unknown> {
  switch (message.type) {
    case 'settings:snapshot': {
      const settings = await loadSettings();
      return { settings, hasKey: settings.authMode === 'api' && (await hasApiKey()) };
    }

    case 'api:models': {
      const config = await resolveConfig({ apiKey: message.apiKey, baseUrl: message.baseUrl });
      const models = await callOffscreen<string[]>('api:models', config);
      return { models };
    }

    case 'api:chat': {
      const config = await resolveConfig({ model: message.model });
      if (!config.model) {
        throw new Error('Модель не выбрана.');
      }
      if (message.timeoutMs && message.timeoutMs > 0) {
        config.timeoutMs = message.timeoutMs;
      }
      const content = await callOffscreen<string>(
        'api:chat',
        config,
        message.messages as ChatMessage[],
      );
      return { content };
    }

    case 'content-scripts:sync': {
      const settings = await loadSettings();
      await syncContentScripts(settings.moodleSites);
      return { ok: true };
    }

    case 'solve': {
      const status = await solverQueue.enqueue({
        requestId: message.requestId,
        question: message.question,
        regenerate: message.regenerate === true,
        tabId,
      });
      return { status };
    }

    case 'solve:cancel':
      solverQueue.cancel(message.requestId);
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isBackgroundRequest(message)) {
    return false;
  }

  handleBackgroundRequest(message, sender.tab?.id)
    .then((response) => sendResponse(response))
    .catch((error: unknown) => sendResponse({ error: userMessage(error) }));
  return true;
});

async function initialize(): Promise<void> {
  const settings = await loadSettings();
  await syncContentScripts(settings.moodleSites);
}

chrome.runtime.onInstalled.addListener(() => {
  void initialize();
});

chrome.runtime.onStartup.addListener(() => {
  void initialize();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[STORAGE_KEY_SETTINGS]) {
    return;
  }
  const oldSites = (changes[STORAGE_KEY_SETTINGS].oldValue as { moodleSites?: string[] } | undefined)
    ?.moodleSites;
  const newSites = (changes[STORAGE_KEY_SETTINGS].newValue as { moodleSites?: string[] } | undefined)
    ?.moodleSites;
  if (JSON.stringify(oldSites ?? []) !== JSON.stringify(newSites ?? [])) {
    void syncContentScripts(newSites ?? []);
  }
});
