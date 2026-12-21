import type { SettingsSnapshotResponse } from '../shared/messaging';
import { hasApiKey, isConfigured, loadSettings, selectedModel } from '../shared/settings';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Не найден элемент #${id}`);
  }
  return element as T;
}

const statusBox = byId<HTMLParagraphElement>('status');
const modelBox = byId<HTMLElement>('model');
const siteBox = byId<HTMLElement>('site');

async function currentOrigin(): Promise<string | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tabs[0]?.url;
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

async function initialize(): Promise<void> {
  let snapshot: SettingsSnapshotResponse | undefined;
  try {
    snapshot = (await chrome.runtime.sendMessage({
      target: 'background',
      type: 'settings:snapshot',
    })) as SettingsSnapshotResponse | undefined;
  } catch {
    snapshot = undefined;
  }

  const settings = snapshot?.settings ?? (await loadSettings());
  const keyPresent = snapshot?.hasKey ?? (await hasApiKey());
  const configured = isConfigured(settings, keyPresent);

  if (configured) {
    statusBox.textContent = 'Готово к работе';
    statusBox.className = 'state ok';
  } else {
    statusBox.textContent = 'Требуется настройка';
    statusBox.className = 'state warn';
  }

  const { model, effort } = selectedModel(settings);
  const prefix = settings.authMode === 'chatgpt' ? 'ChatGPT · ' : '';
  modelBox.textContent = prefix + (model || 'не выбрана') + (effort ? ' · ' + effort : '');
  if (settings.authMode !== 'chatgpt' && !keyPresent) {
    modelBox.textContent = `${modelBox.textContent} (нет ключа)`;
  }

  const origin = await currentOrigin();
  if (!origin) {
    siteBox.textContent = 'недоступен';
  } else if (settings.moodleSites.includes(origin)) {
    siteBox.textContent = `${origin} — включён`;
  } else {
    siteBox.textContent = `${origin} — не добавлен`;
  }
}

byId<HTMLButtonElement>('open-options').addEventListener('click', () => {
  void chrome.runtime.openOptionsPage();
});

void initialize().catch((error: unknown) => {
  statusBox.textContent = error instanceof Error ? error.message : 'Ошибка';
  statusBox.className = 'state error';
});
