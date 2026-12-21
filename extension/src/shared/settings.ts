import { STORAGE_KEY_API_KEY, STORAGE_KEY_SETTINGS } from './constants';
import { isEffort, type EffortSetting } from './effort';
import { normalizeMoodleSite, normalizeApiBaseUrl } from './url';

export type UiMode = 'standard' | 'minimal';

export interface PublicSettings {
  authMode: 'api' | 'chatgpt';
  chatgptAccount: string;
  chatgptModel: string;
  chatgptEffort: EffortSetting;
  apiEffort: EffortSetting;
  apiBaseUrl: string;
  model: string;
  moodleSites: string[];
  autoInsert: boolean;
  uiMode: UiMode;
}

export const DEFAULT_SETTINGS: PublicSettings = {
  authMode: 'api',
  chatgptAccount: '',
  chatgptModel: '',
  chatgptEffort: 'auto',
  apiEffort: 'auto',
  apiBaseUrl: '',
  model: '',
  moodleSites: [],
  autoInsert: false,
  uiMode: 'standard',
};

function normalizeSettings(raw: unknown): PublicSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<PublicSettings>;
  const sites = Array.isArray(value.moodleSites) ? value.moodleSites : [];
  const uniqueSites = Array.from(
    new Set(
      sites
        .filter((site): site is string => typeof site === 'string' && site.trim().length > 0)
        .map((site) => {
          try {
            return normalizeMoodleSite(site);
          } catch {
            return '';
          }
        })
        .filter(Boolean),
    ),
  );
  return {
    authMode: value.authMode === 'chatgpt' ? 'chatgpt' : 'api',
    chatgptAccount: typeof value.chatgptAccount === 'string' ? value.chatgptAccount.trim() : '',
    chatgptModel: typeof value.chatgptModel === 'string' ? value.chatgptModel.trim() : '',
    chatgptEffort: isEffort(value.chatgptEffort) ? value.chatgptEffort : 'auto',
    apiEffort: isEffort(value.apiEffort) ? value.apiEffort : 'auto',
    apiBaseUrl: typeof value.apiBaseUrl === 'string' ? value.apiBaseUrl : '',
    model: typeof value.model === 'string' ? value.model.trim() : '',
    moodleSites: uniqueSites,
    autoInsert: value.autoInsert === true,
    uiMode: value.uiMode === 'minimal' ? 'minimal' : 'standard',
  };
}

export async function loadSettings(): Promise<PublicSettings> {
  const stored = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return normalizeSettings(stored[STORAGE_KEY_SETTINGS]);
}

export async function saveSettings(patch: Partial<PublicSettings>): Promise<PublicSettings> {
  const current = await loadSettings();
  const next = normalizeSettings({ ...current, ...patch });
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: next });
  return next;
}

export async function addMoodleSite(site: string): Promise<PublicSettings> {
  const origin = normalizeMoodleSite(site);
  const current = await loadSettings();
  if (current.moodleSites.includes(origin)) {
    return current;
  }
  return saveSettings({ moodleSites: [...current.moodleSites, origin] });
}

export async function removeMoodleSite(origin: string): Promise<PublicSettings> {
  const current = await loadSettings();
  return saveSettings({ moodleSites: current.moodleSites.filter((site) => site !== origin) });
}

export async function getApiKey(): Promise<string> {
  const stored = await chrome.storage.local.get(STORAGE_KEY_API_KEY);
  const key = stored[STORAGE_KEY_API_KEY];
  return typeof key === 'string' ? key : '';
}

export async function setApiKey(key: string): Promise<void> {
  const trimmed = key.trim();
  if (!trimmed) {
    await chrome.storage.local.remove(STORAGE_KEY_API_KEY);
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEY_API_KEY]: trimmed });
}

export async function clearApiKey(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY_API_KEY);
}

export async function hasApiKey(): Promise<boolean> {
  return (await getApiKey()).length > 0;
}

export function selectedModel(settings: PublicSettings) {
  const account = settings.authMode === 'chatgpt';
  const effort = account ? settings.chatgptEffort : settings.apiEffort;
  return {
    model: account ? settings.chatgptModel : settings.model,
    ...(isEffort(effort) && { effort }),
  };
}

export function isConfigured(settings: PublicSettings, apiKeyPresent: boolean): boolean {
  if (settings.authMode === 'chatgpt') {
    return Boolean(settings.chatgptAccount && settings.chatgptModel);
  }
  if (!apiKeyPresent || !settings.apiBaseUrl.trim() || !settings.model.trim()) {
    return false;
  }
  try {
    normalizeApiBaseUrl(settings.apiBaseUrl);
    return true;
  } catch {
    return false;
  }
}
