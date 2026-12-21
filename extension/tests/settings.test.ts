import { beforeEach, describe, expect, it } from 'vitest';
import {
  addMoodleSite,
  clearApiKey,
  DEFAULT_SETTINGS,
  getApiKey,
  hasApiKey,
  isConfigured,
  loadSettings,
  removeMoodleSite,
  saveSettings,
  setApiKey,
} from '../src/shared/settings';
import { installChromeMock } from './helpers/chrome-mock';

let mock: ReturnType<typeof installChromeMock>;

beforeEach(() => {
  mock = installChromeMock();
});

describe('settings storage', () => {
  it('returns defaults for an empty storage', async () => {
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('saves and merges partial settings', async () => {
    await saveSettings({ apiBaseUrl: 'https://api.example.com/v1', model: 'vision-model' });
    const saved = await saveSettings({ autoInsert: true });
    expect(saved).toEqual({
      ...DEFAULT_SETTINGS,
      apiBaseUrl: 'https://api.example.com/v1',
      model: 'vision-model',
      moodleSites: [],
      autoInsert: true,
      uiMode: 'standard',
    });
    expect(await loadSettings()).toEqual(saved);
  });

  it('stores and normalizes the UI mode', async () => {
    const minimal = await saveSettings({ uiMode: 'minimal' });
    expect(minimal.uiMode).toBe('minimal');

    const invalid = await saveSettings({
      uiMode: 'unknown' as unknown as 'standard',
    });
    expect(invalid.uiMode).toBe('standard');
  });

  it('normalizes and deduplicates Moodle sites', async () => {
    await addMoodleSite('http://127.0.0.1:8000/moodle/');
    await addMoodleSite('http://127.0.0.1:8000/other');
    await addMoodleSite('moodle.example.com');
    const settings = await loadSettings();
    expect(settings.moodleSites).toEqual(['http://127.0.0.1:8000', 'https://moodle.example.com']);
  });

  it('removes a Moodle site', async () => {
    await addMoodleSite('http://127.0.0.1:8000');
    await addMoodleSite('https://moodle.example.com');
    const settings = await removeMoodleSite('http://127.0.0.1:8000');
    expect(settings.moodleSites).toEqual(['https://moodle.example.com']);
  });

  it('stores the API key in local storage only and never in sync', async () => {
    await setApiKey('  secret-key  ');
    expect(await getApiKey()).toBe('secret-key');
    expect(await hasApiKey()).toBe(true);
    expect(mock.storage.local.snapshot()).toHaveProperty('ms_api_key', 'secret-key');
    expect(JSON.stringify(mock.storage.session.snapshot())).not.toContain('secret-key');

    await clearApiKey();
    expect(await getApiKey()).toBe('');
    expect(await hasApiKey()).toBe(false);
  });

  it('ignores empty API keys', async () => {
    await setApiKey('abc');
    await setApiKey('   ');
    expect(await hasApiKey()).toBe(false);
  });

  it('reports whether the extension is configured', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      apiBaseUrl: 'https://api.example.com/v1',
      model: 'm',
      moodleSites: [],
      autoInsert: false,
      uiMode: 'standard' as const,
    };
    expect(isConfigured(settings, true)).toBe(true);
    expect(isConfigured(settings, false)).toBe(false);
    expect(isConfigured({ ...settings, model: '' }, true)).toBe(false);
    expect(isConfigured({ ...settings, apiBaseUrl: '' }, true)).toBe(false);
  });
});
