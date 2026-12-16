// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'src/options/index.html'), 'utf8');

interface ChromeStub {
  storage: {
    local: {
      get: ReturnType<typeof vi.fn>;
      set: ReturnType<typeof vi.fn>;
      remove: ReturnType<typeof vi.fn>;
    };
  };
  runtime: {
    sendMessage: ReturnType<typeof vi.fn>;
  };
  permissions: {
    request: ReturnType<typeof vi.fn>;
    contains: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
}

function mountPage(stored: Record<string, unknown> = {}): ChromeStub {
  document.open();
  document.write(html);
  document.close();

  const data: Record<string, unknown> = { ...stored };
  const stub: ChromeStub = {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const result: Record<string, unknown> = {};
          for (const key of list) {
            if (key in data) {
              result[key] = data[key];
            }
          }
          return result;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(data, items);
        }),
        remove: vi.fn(async (key: string) => {
          delete data[key];
        }),
      },
    },
    runtime: {
      sendMessage: vi.fn(async (message: { type: string }) =>
        message.type === 'content-scripts:sync' ? { ok: true } : { models: ['model-a', 'model-b'] },
      ),
    },
    permissions: {
      request: vi.fn(async () => true),
      contains: vi.fn(async () => true),
      remove: vi.fn(async () => undefined),
    },
  };
  vi.stubGlobal('chrome', stub);
  return stub;
}

function text(id: string): string {
  return document.getElementById(id)?.textContent ?? '';
}

function input(id: string): HTMLInputElement {
  return document.getElementById(id) as HTMLInputElement;
}

function select(id: string): HTMLSelectElement {
  return document.getElementById(id) as HTMLSelectElement;
}

function click(id: string): void {
  (document.getElementById(id) as HTMLButtonElement).click();
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe('options page', () => {
  it('loads saved settings and the saved key state', async () => {
    mountPage({
      ms_settings: {
        apiBaseUrl: 'https://api.example.com/v1',
        model: 'model-a',
        moodleSites: ['http://127.0.0.1:8000'],
        autoInsert: true,
        uiMode: 'minimal',
      },
      ms_api_key: 'secret',
    });

    await import('../src/options/options');

    await vi.waitFor(() => {
      expect(input('api-base-url').value).toBe('https://api.example.com/v1');
    });
    expect(input('model').value).toBe('model-a');
    expect(input('auto-insert').checked).toBe(true);
    expect(select('ui-mode').value).toBe('minimal');
    expect(text('key-status')).toBe('Ключ сохранён');
    expect(text('api-permission-status')).toBe('Доступ к API: выдан');
    expect(text('connection-status')).toBe('Не проверено');
    expect(text('save-status')).toBe('Сохранено');
    expect(document.querySelector('.site-origin')?.textContent).toBe('http://127.0.0.1:8000');
    expect(input('api-key').value).toBe('');
  });

  it('saves normalized settings and the UI mode without blocking on permissions', async () => {
    const chrome = mountPage();
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('api-base-url').value = 'https://api.example.com/v1/chat/completions';
    input('model').value = 'model-b';
    input('auto-insert').checked = true;
    select('ui-mode').value = 'minimal';
    click('save-settings');

    await vi.waitFor(() => {
      expect(chrome.storage.local.set.mock.calls.length).toBeGreaterThan(0);
    });
    expect(text('save-status')).toBe('Сохранено');

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    const saved = (chrome.storage.local.set.mock.calls.at(-1)?.[0] as {
      ms_settings: {
        apiBaseUrl: string;
        model: string;
        autoInsert: boolean;
        uiMode: string;
      };
    }).ms_settings;
    expect(saved.apiBaseUrl).toBe('https://api.example.com/v1');
    expect(saved.model).toBe('model-b');
    expect(saved.autoInsert).toBe(true);
    expect(saved.uiMode).toBe('minimal');
  });

  it('asks to grant API access when checking without permission', async () => {
    const chrome = mountPage();
    chrome.permissions.contains.mockResolvedValue(false);
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('api-base-url').value = 'https://api.example.com/v1';
    click('check-connection');

    await vi.waitFor(() => {
      expect(text('status')).toContain('Разрешить доступ к API');
    });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(text('api-permission-status')).toBe('Доступ к API: не выдан');
    expect(text('connection-status')).toBe('Нет доступа к API');
  });

  it('grants API access through the dedicated button', async () => {
    const chrome = mountPage();
    let granted = false;
    chrome.permissions.contains.mockImplementation(async () => granted);
    chrome.permissions.request.mockImplementation(async () => {
      granted = true;
      return true;
    });
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('api-base-url').value = 'https://api.example.com/v1';
    click('grant-api-access');

    await vi.waitFor(() => {
      expect(text('status')).toBe('Доступ к API разрешён.');
    });
    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://api.example.com/*'],
    });
    expect(text('api-permission-status')).toBe('Доступ к API: выдан');
  });

  it('adds a Moodle site with a host permission request', async () => {
    const chrome = mountPage();
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('site-input').value = 'http://127.0.0.1:8000/moodle/';
    click('add-site');

    await vi.waitFor(() => {
      expect(text('status')).toContain('Сайт добавлен');
    });
    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['http://127.0.0.1:8000/*'],
    });
    expect(document.querySelector('.site-origin')?.textContent).toBe('http://127.0.0.1:8000');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      target: 'background',
      type: 'content-scripts:sync',
    });
  });

  it('saves the API key without exposing the stored value', async () => {
    const chrome = mountPage();
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('api-key').value = '  new-secret  ';
    click('save-key');

    await vi.waitFor(() => {
      expect(text('key-status')).toBe('Ключ сохранён');
    });
    expect(input('api-key').value).toBe('');
    const saved = chrome.storage.local.set.mock.calls.at(-1)?.[0] as { ms_api_key: string };
    expect(saved.ms_api_key).toBe('new-secret');
  });

  it('checks the connection, loads models and shows the result next to the button', async () => {
    mountPage();
    await import('../src/options/options');
    await vi.waitFor(() => expect(text('key-status')).toBe('Ключ не задан'));

    input('api-base-url').value = 'https://api.example.com/v1';
    click('check-connection');

    await vi.waitFor(() => {
      expect(text('connection-status')).toBe('Подключение работает');
    });
    const options = Array.from(document.querySelectorAll('#model-options option')).map(
      (option) => (option as HTMLOptionElement).value,
    );
    expect(options).toEqual(['model-a', 'model-b']);
  });
});
