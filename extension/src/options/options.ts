import {
  originPattern,
  removeOriginPermission,
  requestOriginPermission,
} from '../shared/permissions';
import {
  addMoodleSite,
  clearApiKey,
  hasApiKey,
  loadSettings,
  removeMoodleSite,
  saveSettings,
  setApiKey,
  type PublicSettings,
} from '../shared/settings';
import { normalizeApiBaseUrl, normalizeMoodleSite, originOfUrl } from '../shared/url';

interface ModelsReply {
  models?: string[];
  error?: string;
}

interface SyncReply {
  ok?: boolean;
  error?: string;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Не найден элемент #${id}`);
  }
  return element as T;
}

const baseUrlInput = byId<HTMLInputElement>('api-base-url');
const keyInput = byId<HTMLInputElement>('api-key');
const keyStatus = byId<HTMLSpanElement>('key-status');
const modelInput = byId<HTMLInputElement>('model');
const modelOptions = byId<HTMLDataListElement>('model-options');
const siteInput = byId<HTMLInputElement>('site-input');
const siteList = byId<HTMLUListElement>('site-list');
const autoInsertInput = byId<HTMLInputElement>('auto-insert');
const uiModeInput = byId<HTMLSelectElement>('ui-mode');
const permissionStatus = byId<HTMLSpanElement>('api-permission-status');
const connectionStatus = byId<HTMLSpanElement>('connection-status');
const saveStatus = byId<HTMLSpanElement>('save-status');
const statusBox = byId<HTMLDivElement>('status');

let currentSettings: PublicSettings = {
  apiBaseUrl: '',
  model: '',
  moodleSites: [],
  autoInsert: false,
  uiMode: 'standard',
};

function setStatus(text: string, kind: 'ok' | 'error' | 'info' = 'info'): void {
  statusBox.textContent = text;
  statusBox.className = `status${kind === 'info' ? '' : ` ${kind}`}`;
}

function setBadge(
  element: HTMLSpanElement,
  text: string,
  kind: 'ok' | 'error' | 'neutral' = 'neutral',
): void {
  element.textContent = text;
  const extra = kind === 'ok' ? ' ok' : kind === 'error' ? ' error' : '';
  element.className = `badge${extra}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function renderKeyStatus(present: boolean): void {
  keyStatus.textContent = present ? 'Ключ сохранён' : 'Ключ не задан';
  keyStatus.className = `badge${present ? ' ok' : ''}`;
}

function renderApiPermission(present: boolean | null): void {
  if (present === null) {
    permissionStatus.textContent = 'Доступ к API: не задан';
    permissionStatus.className = 'badge';
    return;
  }
  permissionStatus.textContent = present ? 'Доступ к API: выдан' : 'Доступ к API: не выдан';
  permissionStatus.className = `badge${present ? ' ok' : ''}`;
}

function renderSites(): void {
  siteList.replaceChildren();
  if (currentSettings.moodleSites.length === 0) {
    const empty = document.createElement('li');
    empty.textContent = 'Сайты не добавлены.';
    siteList.append(empty);
    return;
  }
  for (const origin of currentSettings.moodleSites) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'site-origin';
    label.textContent = origin;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.dataset.origin = origin;
    remove.textContent = 'Удалить';
    item.append(label, remove);
    siteList.append(item);
  }
}

async function refresh(): Promise<void> {
  currentSettings = await loadSettings();
  renderKeyStatus(await hasApiKey());
  baseUrlInput.value = currentSettings.apiBaseUrl;
  modelInput.value = currentSettings.model;
  autoInsertInput.checked = currentSettings.autoInsert;
  uiModeInput.value = currentSettings.uiMode;
  renderSites();
  setBadge(saveStatus, 'Сохранено');
  setBadge(connectionStatus, 'Не проверено');
  await refreshApiPermissionBadge();
}

function normalizedBaseUrlOrThrow(): string | null {
  const raw = baseUrlInput.value.trim();
  if (!raw) {
    return null;
  }
  return normalizeApiBaseUrl(raw);
}

async function hasApiPermission(baseUrl: string): Promise<boolean | null> {
  if (!baseUrl) {
    return null;
  }
  try {
    return await chrome.permissions.contains({
      origins: [originPattern(originOfUrl(baseUrl))],
    });
  } catch {
    return false;
  }
}

async function refreshApiPermissionBadge(): Promise<boolean | null> {
  let normalizedBase: string | null = null;
  try {
    normalizedBase = normalizedBaseUrlOrThrow();
  } catch {
    normalizedBase = null;
  }
  const present = normalizedBase ? await hasApiPermission(normalizedBase) : null;
  renderApiPermission(present);
  return present;
}

async function ensureApiPermission(baseUrl: string): Promise<boolean> {
  const present = await hasApiPermission(baseUrl);
  if (present) {
    renderApiPermission(true);
    return true;
  }
  renderApiPermission(false);
  setStatus(
    'Нет доступа к домену API. Нажмите «Разрешить доступ к API» и подтвердите запрос браузера.',
    'error',
  );
  return false;
}

async function grantApiAccess(): Promise<void> {
  let normalizedBase: string;
  try {
    const value = normalizedBaseUrlOrThrow();
    if (!value) {
      setStatus('Сначала укажите базовый URL API.', 'error');
      return;
    }
    normalizedBase = value;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Некорректный URL.', 'error');
    return;
  }

  setStatus('Запрашиваю разрешение на доступ к домену API...');
  try {
    const granted = await withTimeout(
      requestOriginPermission(originOfUrl(normalizedBase)),
      30_000,
      'Разрешение не получено. Проверьте диалог браузера и повторите.',
    );
    await refreshApiPermissionBadge();
    setStatus(
      granted ? 'Доступ к API разрешён.' : 'Доступ к API не выдан.',
      granted ? 'ok' : 'error',
    );
  } catch (error) {
    await refreshApiPermissionBadge();
    setStatus(
      error instanceof Error ? error.message : 'Не удалось получить разрешение.',
      'error',
    );
  }
}

function populateModels(models: string[]): void {
  modelOptions.replaceChildren();
  for (const id of models) {
    const option = document.createElement('option');
    option.value = id;
    modelOptions.append(option);
  }
}

async function syncContentScripts(): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({
      target: 'background',
      type: 'content-scripts:sync',
    })) as SyncReply | undefined;
    if (reply?.error) {
      setStatus(reply.error, 'error');
    }
  } catch {
    // Service worker may be restarting; settings are already persisted.
  }
}

async function saveKey(): Promise<void> {
  const value = keyInput.value.trim();
  if (!value) {
    setStatus('Введите ключ API, чтобы сохранить его.', 'error');
    return;
  }
  await setApiKey(value);
  keyInput.value = '';
  renderKeyStatus(true);
  setStatus('Ключ сохранён.', 'ok');
}

async function deleteKey(): Promise<void> {
  await clearApiKey();
  keyInput.value = '';
  renderKeyStatus(false);
  setStatus('Ключ удалён.', 'ok');
}

async function checkConnection(): Promise<void> {
  let normalizedBase: string;
  try {
    const value = normalizedBaseUrlOrThrow();
    if (!value) {
      setStatus('Сначала укажите базовый URL API.', 'error');
      return;
    }
    normalizedBase = value;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Некорректный URL.', 'error');
    return;
  }

  if (!(await ensureApiPermission(normalizedBase))) {
    setBadge(connectionStatus, 'Нет доступа к API', 'error');
    return;
  }

  setBadge(connectionStatus, 'Проверяю…');
  setStatus('');
  try {
    const reply = (await chrome.runtime.sendMessage({
      target: 'background',
      type: 'api:models',
      baseUrl: normalizedBase,
      apiKey: keyInput.value.trim() || undefined,
    })) as ModelsReply | undefined;

    if (!reply || reply.error) {
      setBadge(connectionStatus, 'Не удалось подключиться', 'error');
      setStatus(reply?.error ?? 'Подключение не работает.', 'error');
      return;
    }
    populateModels(reply.models ?? []);
    setBadge(connectionStatus, 'Подключение работает', 'ok');
  } catch (error) {
    setBadge(connectionStatus, 'Не удалось подключиться', 'error');
    setStatus(error instanceof Error ? error.message : 'Подключение не работает.', 'error');
  }
}

async function addSite(): Promise<void> {
  let origin: string;
  try {
    origin = normalizeMoodleSite(siteInput.value);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Некорректный URL сайта.', 'error');
    return;
  }

  setStatus(`Запрашиваю доступ к сайту ${origin}...`);
  try {
    const granted = await withTimeout(
      requestOriginPermission(origin),
      120_000,
      'Разрешение на доступ к сайту не получено. Проверьте диалог браузера и повторите.',
    );
    if (!granted) {
      setStatus('Доступ к сайту не выдан.', 'error');
      return;
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Доступ к сайту не выдан.', 'error');
    return;
  }

  currentSettings = await addMoodleSite(origin);
  siteInput.value = '';
  renderSites();
  await syncContentScripts();
  setStatus(`Сайт добавлен: ${origin}`, 'ok');
}

async function removeSite(origin: string): Promise<void> {
  currentSettings = await removeMoodleSite(origin);
  renderSites();
  await syncContentScripts();
  await removeOriginPermission(origin);
  setStatus(`Сайт удалён: ${origin}`, 'ok');
}

async function saveAll(): Promise<void> {
  let normalizedBase: string;
  try {
    normalizedBase = normalizedBaseUrlOrThrow() ?? '';
  } catch (error) {
    setBadge(saveStatus, 'Ошибка', 'error');
    setStatus(error instanceof Error ? error.message : 'Некорректный URL.', 'error');
    return;
  }

  currentSettings = await saveSettings({
    apiBaseUrl: normalizedBase,
    model: modelInput.value.trim(),
    autoInsert: autoInsertInput.checked,
    uiMode: uiModeInput.value === 'minimal' ? 'minimal' : 'standard',
    moodleSites: currentSettings.moodleSites,
  });
  baseUrlInput.value = currentSettings.apiBaseUrl;
  modelInput.value = currentSettings.model;
  await syncContentScripts();
  const permission = await refreshApiPermissionBadge();
  if (currentSettings.apiBaseUrl && permission === false) {
    setBadge(saveStatus, 'Сохранено, нужен доступ к API', 'error');
    setStatus(
      'Настройки сохранены. Осталось разрешить доступ к домену API кнопкой «Разрешить доступ к API».',
      'error',
    );
  } else {
    setBadge(saveStatus, 'Сохранено', 'ok');
    setStatus('');
  }
}

byId<HTMLButtonElement>('save-key').addEventListener('click', () => {
  void saveKey();
});
byId<HTMLButtonElement>('clear-key').addEventListener('click', () => {
  void deleteKey();
});
byId<HTMLButtonElement>('check-connection').addEventListener('click', () => {
  void checkConnection();
});
byId<HTMLButtonElement>('grant-api-access').addEventListener('click', () => {
  void grantApiAccess();
});
byId<HTMLButtonElement>('add-site').addEventListener('click', () => {
  void addSite();
});
byId<HTMLButtonElement>('save-settings').addEventListener('click', () => {
  void saveAll();
});

const markUnsaved = (): void => {
  setBadge(saveStatus, 'Не сохранено');
  setBadge(connectionStatus, 'Не проверено');
};
baseUrlInput.addEventListener('input', markUnsaved);
modelInput.addEventListener('input', markUnsaved);
autoInsertInput.addEventListener('change', markUnsaved);
uiModeInput.addEventListener('change', markUnsaved);
baseUrlInput.addEventListener('change', () => {
  void refreshApiPermissionBadge();
});
window.addEventListener('focus', () => {
  void refreshApiPermissionBadge();
});

siteList.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.tagName !== 'BUTTON') {
    return;
  }
  const origin = target.dataset.origin;
  if (origin) {
    void removeSite(origin);
  }
});

void refresh().catch((error: unknown) => {
  setStatus(error instanceof Error ? error.message : 'Не удалось загрузить настройки.', 'error');
});
