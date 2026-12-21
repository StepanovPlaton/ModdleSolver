import { cancelAccountRequest, requestNative, type Account } from '../shared/chatgpt';
import { effortOptions, isEffort, type ModelOption } from '../shared/effort';
import {
  originPattern,
  removeOriginPermission,
  requestOriginPermission,
} from '../shared/permissions';
import {
  addMoodleSite,
  clearApiKey,
  DEFAULT_SETTINGS,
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

const authMode = byId<HTMLSelectElement>('auth-mode');
const account = byId<HTMLSelectElement>('account');
const login = byId<HTMLButtonElement>('login');
const cancelLogin = byId<HTMLButtonElement>('cancel-login');
const logout = byId<HTMLButtonElement>('logout');
const check = byId<HTMLButtonElement>('check-connection');
const accountStatus = byId<HTMLParagraphElement>('account-status');
const baseUrlInput = byId<HTMLInputElement>('api-base-url');
const keyInput = byId<HTMLInputElement>('api-key');
const keyStatus = byId<HTMLSpanElement>('key-status');
const modelInput = byId<HTMLInputElement>('model');
const modelPicker = byId<HTMLSelectElement>('model-picker');
const modelOptions = byId<HTMLOptGroupElement>('model-options');
const effortInput = byId<HTMLSelectElement>('effort');
const modelHint = byId<HTMLParagraphElement>('model-hint');
const effortHint = byId<HTMLParagraphElement>('effort-hint');
const siteInput = byId<HTMLInputElement>('site-input');
const siteList = byId<HTMLUListElement>('site-list');
const autoInsertInput = byId<HTMLInputElement>('auto-insert');
const uiModeInput = byId<HTMLSelectElement>('ui-mode');
const permissionStatus = byId<HTMLSpanElement>('api-permission-status');
const connectionStatus = byId<HTMLSpanElement>('connection-status');
const saveStatus = byId<HTMLSpanElement>('save-status');
const statusBox = byId<HTMLDivElement>('status');

let currentSettings: PublicSettings = DEFAULT_SETTINGS;
const usingChatGPT = () => authMode.value === 'chatgpt';
let accounts: Account[] = [];
let apiModel = '';
let accountModel = '';
let apiEffort = 'auto';
let accountEffort = 'auto';
let catalog: ModelOption[] = [];
const apiSuggestions = [
  'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol',
  'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini',
  'gpt-5.4-nano', 'gpt-5.2', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4o-mini',
].map(slug => ({ slug, display_name: slug }));
const signedIn = () => accounts.some(item => item.id === account.value && item.signedIn);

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
  authMode.value = currentSettings.authMode;
  apiModel = currentSettings.model;
  accountModel = currentSettings.chatgptModel;
  apiEffort = currentSettings.apiEffort;
  accountEffort = currentSettings.chatgptEffort;
  renderMode();
  autoInsertInput.checked = currentSettings.autoInsert;
  uiModeInput.value = currentSettings.uiMode;
  renderSites();
  setBadge(saveStatus, 'Сохранено');
  setBadge(connectionStatus, 'Не проверено');
  if (usingChatGPT()) await accountAction('accounts');
  else await refreshApiPermissionBadge();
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

function renderEffort(preferred: string): void {
  const slug = modelInput.value.trim();
  const model = catalog.find(item => item.slug === slug) ?? { slug, display_name: slug };
  const levels = slug ? effortOptions(model, usingChatGPT()) : [];
  const auto = model.defaultEffort ? `Авто (по умолчанию ${model.defaultEffort})` : 'Авто';
  effortInput.replaceChildren(new Option(auto, 'auto'), ...levels.map(level => new Option(level, level)));
  effortInput.value = levels.some(level => level === preferred) ? preferred : 'auto';
  effortInput.disabled = !levels.length;
  effortHint.textContent = !slug ? 'Сначала выберите модель.'
    : !levels.length ? 'Модель не поддерживает настройку effort.'
    : 'Чем выше уровень, тем дольше может занять ответ и тем больше токенов он может потребовать. «Авто» оставляет настройку модели по умолчанию.';
}

function populateModels(models: ModelOption[], preferred = effortInput.value): void {
  catalog = models;
  const suggestions = models === apiSuggestions;
  modelOptions.label = suggestions ? 'Примеры OpenAI' : `Модели провайдера (${models.length})`;
  modelOptions.hidden = models.length === 0;
  modelOptions.replaceChildren(...models.map(m => new Option(m.display_name, m.slug)));
  const current = modelInput.value.trim();
  const custom = Boolean(current && !models.some(m => m.slug === current));
  modelPicker.value = custom ? 'custom' : current;
  modelInput.hidden = !custom;
  modelHint.textContent = suggestions ? 'Доступ зависит от ключа. Проверьте подключение, чтобы получить список провайдера.'
    : usingChatGPT() ? 'Доступ к моделям определяется вашим аккаунтом ChatGPT.' : '';
  renderEffort(preferred);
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

function renderMode(): void {
  byId('account-fields').hidden = !usingChatGPT();
  byId('api-fields').hidden = usingChatGPT();
  modelInput.value = usingChatGPT() ? accountModel : apiModel;
  populateModels(usingChatGPT() ? [] : apiSuggestions, usingChatGPT() ? accountEffort : apiEffort);
  setStatus('');
}

function renderAccounts(items: Account[], selected: string): void {
  accounts = items;
  account.replaceChildren(...items.map(item =>
    new Option(item.label + (item.signedIn ? '' : ' (нужен вход)'), item.id)),
    new Option('Добавить аккаунт', ''));
  account.value = items.some(item => item.id === selected) ? selected : items[0]?.id ?? '';
}

async function loadAccountModels(): Promise<void> {
  if (!signedIn()) throw new Error('Войдите в ChatGPT и разрешите использование плана.');
  const { models = [] } = await requestNative({ type: 'models', accountId: account.value });
  if (!modelInput.value.trim()) {
    modelInput.value = models[0]?.slug ?? '';
    markUnsaved();
  }
  const previous = effortInput.value;
  populateModels(models);
  if (previous !== effortInput.value) markUnsaved();
  setBadge(connectionStatus, `Получено моделей — ${models.length}`, 'ok');
  accountStatus.textContent = currentSettings.authMode === 'chatgpt' &&
    currentSettings.chatgptAccount === account.value ? 'Вход выполнен.' : 'Чтобы использовать аккаунт, сохраните настройки.';
}

async function accountAction(action: 'accounts' | 'login' | 'logout' | 'models'): Promise<void> {
  authMode.disabled = login.disabled = logout.disabled = account.disabled = check.disabled = modelPicker.disabled = true;
  byId<HTMLButtonElement>('save-settings').disabled = true;
  const selected = account.value || (action === 'accounts' ? currentSettings.chatgptAccount : '');
  accountStatus.textContent = action === 'login' ? 'Завершите вход в новой вкладке…' : 'Проверяю…';
  setBadge(connectionStatus, 'Не проверено');
  try {
    const permission: chrome.permissions.Permissions = { permissions: ['nativeMessaging'] };
    const granted = action === 'accounts'
      ? await chrome.permissions.contains(permission)
      : await chrome.permissions.request(permission);
    if (!granted) {
      accountStatus.textContent = 'Нажмите «Продолжить с ChatGPT» и разрешите доступ к локальному модулю.';
      return;
    }
    if (action === 'models') {
      if (!accounts.length) {
        const reply = await requestNative({ type: 'accounts' });
        renderAccounts(reply.accounts ?? [], currentSettings.chatgptAccount);
      }
      await loadAccountModels();
      return;
    }
    cancelLogin.hidden = action !== 'login';
    const reply = await requestNative(
      action === 'accounts' ? { type: action } : { type: action, accountId: selected },
      action === 'login' ? 'login' : undefined,
    );
    cancelLogin.hidden = true;
    renderAccounts(reply.accounts ?? [], reply.accountId ?? selected);
    if (action === 'login') {
      markUnsaved();
      if (!(await chrome.storage.local.get('ms_plan_notice')).ms_plan_notice) {
        window.alert('Moodle Solver будет использовать лимиты вашего плана ChatGPT или кредиты. Управлять расходами можно в настройках ChatGPT.');
        await chrome.storage.local.set({ ms_plan_notice: true });
      }
      await loadAccountModels();
    } else if (action === 'logout') {
      if (currentSettings.chatgptAccount === selected) {
        currentSettings = await saveSettings({ chatgptAccount: '' });
      }
      populateModels([]);
      accountStatus.textContent = reply.warning ?? 'Вы вышли из ChatGPT.';
    } else {
      accountStatus.textContent = signedIn() ? 'Вход выполнен.' : 'Войдите в ChatGPT.';
      if (signedIn()) await loadAccountModels();
    }
  } catch (error) {
    setBadge(connectionStatus, 'Нет подключения', 'error');
    accountStatus.textContent = error instanceof Error ? error.message : 'Не удалось подключиться к ChatGPT.';
  } finally {
    cancelLogin.hidden = true;
    authMode.disabled = login.disabled = account.disabled = check.disabled = modelPicker.disabled = false;
    byId<HTMLButtonElement>('save-settings').disabled = false;
    logout.disabled = !signedIn();
  }
}

async function checkConnection(): Promise<void> {
  if (usingChatGPT()) return accountAction('models');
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
    populateModels((reply.models ?? []).map(slug => ({ slug, display_name: slug })));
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
  if (usingChatGPT() && (!signedIn() || !modelInput.value.trim())) {
    setBadge(saveStatus, 'Нужны вход и модель', 'error');
    setStatus('Войдите в ChatGPT и выберите модель.', 'error');
    return;
  }
  let normalizedBase: string;
  try {
    normalizedBase = usingChatGPT() ? currentSettings.apiBaseUrl : normalizedBaseUrlOrThrow() ?? '';
  } catch (error) {
    setBadge(saveStatus, 'Ошибка', 'error');
    setStatus(error instanceof Error ? error.message : 'Некорректный URL.', 'error');
    return;
  }

  const effort = isEffort(effortInput.value) ? effortInput.value : 'auto';
  currentSettings = await saveSettings({
    authMode: usingChatGPT() ? 'chatgpt' : 'api',
    chatgptAccount: usingChatGPT() ? account.value : currentSettings.chatgptAccount,
    chatgptModel: usingChatGPT() ? modelInput.value.trim() : currentSettings.chatgptModel,
    chatgptEffort: usingChatGPT() ? effort : currentSettings.chatgptEffort,
    apiEffort: usingChatGPT() ? currentSettings.apiEffort : effort,
    apiBaseUrl: normalizedBase,
    model: usingChatGPT() ? currentSettings.model : modelInput.value.trim(),
    autoInsert: autoInsertInput.checked,
    uiMode: uiModeInput.value === 'minimal' ? 'minimal' : 'standard',
    moodleSites: currentSettings.moodleSites,
  });
  baseUrlInput.value = currentSettings.apiBaseUrl;
  modelInput.value = usingChatGPT() ? currentSettings.chatgptModel : currentSettings.model;
  await syncContentScripts();
  if (usingChatGPT()) {
    setBadge(saveStatus, 'Сохранено', 'ok');
    accountStatus.textContent = 'Используется план ChatGPT.';
    setStatus('');
    return;
  }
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
authMode.addEventListener('change', () => {
  if (usingChatGPT()) {
    apiModel = modelInput.value;
    apiEffort = effortInput.value;
  } else {
    accountModel = modelInput.value;
    accountEffort = effortInput.value;
  }
  renderMode();
  markUnsaved();
  if (usingChatGPT()) void accountAction('accounts');
  else void refreshApiPermissionBadge();
});
login.addEventListener('click', () => void accountAction('login'));
cancelLogin.addEventListener('click', () => cancelAccountRequest('login'));
logout.addEventListener('click', () => void accountAction('logout'));
account.addEventListener('change', () => {
  modelInput.value = '';
  populateModels([]);
  markUnsaved();
  logout.disabled = !signedIn();
  if (signedIn()) void accountAction('models');
  else accountStatus.textContent = 'Войдите в ChatGPT.';
});
baseUrlInput.addEventListener('input', () => {
  if (catalog !== apiSuggestions) populateModels(apiSuggestions);
  markUnsaved();
});
modelPicker.addEventListener('change', () => {
  const custom = modelPicker.value === 'custom';
  modelInput.hidden = !custom;
  modelInput.value = custom ? '' : modelPicker.value;
  if (custom) modelInput.focus();
  renderEffort(effortInput.value);
  markUnsaved();
});
modelInput.addEventListener('input', () => {
  renderEffort(effortInput.value);
  markUnsaved();
});
effortInput.addEventListener('change', markUnsaved);
autoInsertInput.addEventListener('change', markUnsaved);
uiModeInput.addEventListener('change', markUnsaved);
baseUrlInput.addEventListener('change', () => {
  void refreshApiPermissionBadge();
});
window.addEventListener('focus', () => {
  if (!usingChatGPT()) void refreshApiPermissionBadge();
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
