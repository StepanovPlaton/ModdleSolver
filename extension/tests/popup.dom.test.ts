// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'src/popup/index.html'), 'utf8');

interface ChromeStub {
  runtime: {
    sendMessage: ReturnType<typeof vi.fn>;
    openOptionsPage: ReturnType<typeof vi.fn>;
  };
  tabs: {
    query: ReturnType<typeof vi.fn>;
  };
}

function mountPage(): ChromeStub {
  document.open();
  document.write(html);
  document.close();

  const stub: ChromeStub = {
    runtime: {
      sendMessage: vi.fn(),
      openOptionsPage: vi.fn(),
    },
    tabs: {
      query: vi.fn(async () => [{ url: 'http://127.0.0.1:8000/mod/quiz/attempt.php?attempt=1' }]),
    },
  };
  vi.stubGlobal('chrome', stub);
  return stub;
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe('popup', () => {
  it('shows the setup required state without API settings', async () => {
    const chrome = mountPage();
    chrome.runtime.sendMessage.mockResolvedValue({
      settings: { apiBaseUrl: '', model: '', moodleSites: [], autoInsert: false },
      hasKey: false,
    });

    await import('../src/popup/popup');

    await vi.waitFor(() => {
      expect(document.getElementById('status')?.textContent).toBe('Требуется настройка');
    });
    expect(document.getElementById('model')?.textContent).toContain('не выбрана');
    expect(document.getElementById('site')?.textContent).toContain('не добавлен');
  });

  it('shows the configured state with the selected model', async () => {
    const chrome = mountPage();
    chrome.runtime.sendMessage.mockResolvedValue({
      settings: {
        apiBaseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        moodleSites: ['http://127.0.0.1:8000'],
        autoInsert: false,
      },
      hasKey: true,
    });

    await import('../src/popup/popup');

    await vi.waitFor(() => {
      expect(document.getElementById('status')?.textContent).toBe('Готово к работе');
    });
    expect(document.getElementById('model')?.textContent).toBe('gpt-4o-mini');
    expect(document.getElementById('site')?.textContent).toContain('включён');
  });
});
