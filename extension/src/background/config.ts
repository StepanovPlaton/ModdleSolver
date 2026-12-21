import { DEFAULT_TIMEOUT_MS } from '../shared/constants';
import { ApiError } from '../shared/errors';
import { hasOriginPermission } from '../shared/permissions';
import { getApiKey, isConfigured, loadSettings, selectedModel } from '../shared/settings';
import type { ApiConfig, SolverConfig } from '../shared/types';
import { normalizeApiBaseUrl, originOfUrl } from '../shared/url';

export interface ConfigOverrides {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export async function resolveConfig(overrides: ConfigOverrides = {}): Promise<ApiConfig> {
  const settings = await loadSettings();
  const apiKey = overrides.apiKey?.trim() || (await getApiKey());
  if (!apiKey) {
    throw new ApiError('unauthorized', 'Ключ API не настроен.');
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeApiBaseUrl(overrides.baseUrl?.trim() || settings.apiBaseUrl);
  } catch (error) {
    throw new ApiError(
      'bad_request',
      error instanceof Error ? error.message : 'Некорректный базовый URL API.',
    );
  }

  const origin = originOfUrl(baseUrl);
  if (!(await hasOriginPermission(origin))) {
    throw new Error('Нет доступа к домену API. Откройте настройки и разрешите доступ.');
  }

  return {
    baseUrl,
    apiKey,
    model: overrides.model?.trim() || settings.model,
    ...(settings.apiEffort !== 'auto' && (!overrides.model || overrides.model === settings.model)
      && { effort: settings.apiEffort }),
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };
}

/** Returns null when the extension is not configured yet. */
export async function getSolverConfig(): Promise<SolverConfig | null> {
  const settings = await loadSettings();
  if (settings.authMode === 'chatgpt') {
    return isConfigured(settings, false)
      ? { accountId: settings.chatgptAccount, ...selectedModel(settings) }
      : null;
  }
  const apiKey = await getApiKey();
  if (!isConfigured(settings, Boolean(apiKey))) {
    return null;
  }
  return resolveConfig();
}
