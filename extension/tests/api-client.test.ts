import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chatRequest,
  extractChatContent,
  listModelsRequest,
  requestJson,
} from '../src/shared/api-client';
import { ApiError } from '../src/shared/errors';
import type { ApiConfig } from '../src/shared/types';

const config: ApiConfig = {
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-secret',
  model: 'vision-model',
  timeoutMs: 1_000,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listModelsRequest', () => {
  it('sends authorization and normalizes model ids', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(listModelsRequest(config)).resolves.toEqual(['a', 'b']);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/models');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret');
  });

  it('classifies HTTP errors without leaking the key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      jsonResponse({ error: { message: 'Bad key sk-secret' } }, 401)));

    const error = await listModelsRequest(config).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('unauthorized');
    expect((error as ApiError).message).not.toContain('sk-secret');
  });

  it('classifies rate limiting and server errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 429)));
    await expect(listModelsRequest(config)).rejects.toMatchObject({ code: 'rate_limited' });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 503)));
    await expect(listModelsRequest(config)).rejects.toMatchObject({ code: 'server' });
  });

  it('classifies invalid JSON and network errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })));
    await expect(listModelsRequest(config)).rejects.toMatchObject({ code: 'invalid_response' });

    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('connection refused');
    }));
    await expect(listModelsRequest(config)).rejects.toMatchObject({ code: 'network' });
  });

  it('classifies timeouts and cancels from the abort signal', async () => {
    const timeout = new AbortController();
    timeout.abort('timeout');
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    }));
    await expect(requestJson('https://x', config, { signal: timeout.signal })).rejects.toMatchObject({
      code: 'timeout',
    });

    const canceled = new AbortController();
    canceled.abort('canceled');
    await expect(requestJson('https://x', config, { signal: canceled.signal })).rejects.toMatchObject({
      code: 'canceled',
    });
  });
});

describe('chatRequest', () => {
  it('posts model and messages and returns text content', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      chatRequest(config, [{ role: 'user', content: 'hi' }]),
    ).resolves.toBe('{"ok":true}');

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: unknown[];
      stream: boolean;
    };
    expect(body.model).toBe('vision-model');
    expect(body.messages).toHaveLength(1);
    expect(body.stream).toBe(false);
  });

  it('extracts array content and rejects empty content', () => {
    expect(extractChatContent({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }))
      .toBe('a\nb');
    expect(() => extractChatContent({ choices: [{ message: { content: '' } }] }))
      .toThrowError(ApiError);
  });

  it('requires a model and messages', async () => {
    await expect(chatRequest({ ...config, model: '' }, [{ role: 'user', content: 'x' }]))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(chatRequest(config, [])).rejects.toMatchObject({ code: 'bad_request' });
  });
});
