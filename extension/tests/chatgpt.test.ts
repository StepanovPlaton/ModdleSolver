import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSolverConfig } from '../src/background/config';
import { login, parseCallback, refresh, revoke } from '../src/native/auth';
import { openai, readResponse, responsesBody } from '../src/native/openai';
import { withVault } from '../src/native/vault';
import { isConfigured, saveSettings, setApiKey } from '../src/shared/settings';
import { cancelAccountRequest, chatWithAccount } from '../src/shared/chatgpt';
import { installChromeMock } from './helpers/chrome-mock';

afterEach(() => vi.unstubAllGlobals());

describe('ChatGPT sign-in', () => {
  it('requires an account and model and isolates the API key provider', async () => {
    installChromeMock();
    await setApiKey('secret');
    const empty = await saveSettings({ authMode: 'chatgpt', apiBaseUrl: 'https://other.example', model: 'api' });
    expect(isConfigured(empty, true)).toBe(false);
    expect(await getSolverConfig()).toBeNull();
    const settings = await saveSettings({ chatgptAccount: 'profile', chatgptModel: 'plan' });
    expect(isConfigured(settings, false)).toBe(true);
    expect(await getSolverConfig()).toEqual({ model: 'plan', accountId: 'profile' });
    await saveSettings({ apiEffort: 'low', chatgptEffort: 'max' });
    expect(await getSolverConfig()).toEqual({ model: 'plan', accountId: 'profile', effort: 'max' });
  });

  it('rejects invalid callbacks, including client substitutions', () => {
    const query = new URLSearchParams('state=ok&code=c');
    expect(() => parseCallback(query, 'ok')).toThrow();
    expect(parseCallback(query, 'ok', 'saved')).toEqual({ client: 'saved', code: 'c' });
    query.set('client_id', 'other');
    expect(() => parseCallback(query, 'ok', 'saved')).toThrow();
    expect(() => parseCallback(query, 'wrong')).toThrow();
    query.set('client_id', 'dynamic_agent_client');
    expect(() => parseCallback(query, 'ok')).toThrow();
    query.set('error', 'access_denied');
    expect(() => parseCallback(query, 'ok')).toThrow();
  });

  it('registers via loopback with PKCE, verifies a signed ID token, rotates and revokes tokens', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const localFetch = globalThis.fetch;
    let query: URLSearchParams;
    let callback: Promise<Response>;
    const mocked = vi.fn(async (url: string, init: RequestInit) => {
      if (url === 'https://auth.openai.com/.well-known/jwks.json') {
        return Response.json({ keys: [await exportJWK(publicKey)] });
      }
      const fields = init.body as URLSearchParams;
      expect(fields.get('client_id')).toBe('issued');
      if (url === 'https://auth.openai.com/api/accounts/oauth/revoke') {
        expect(fields.get('token')).toBe('rotated');
        return new Response(null);
      }
      expect(url).toBe('https://auth.openai.com/api/accounts/oauth/token');
      expect(fields.get('resource')).toBe('https://api.openai.com/v1');
      const tokens = { expires_in: 3600, token_type: 'Bearer', access_token: 'access' };
      if (fields.get('grant_type') === 'refresh_token') {
        expect(fields.get('refresh_token')).toBe('original');
        expect(fields.has('scope')).toBe(false);
        return Response.json({ ...tokens, refresh_token: 'rotated' });
      }
      expect(fields.get('redirect_uri')).toBe(query.get('redirect_uri'));
      const hash = createHash('sha256').update(fields.get('code_verifier')!).digest('base64url');
      expect(hash).toBe(query.get('code_challenge'));
      const jwt = await new SignJWT({ nonce: query.get('nonce') }).setProtectedHeader({ alg: 'RS256' })
        .setIssuer('https://auth.openai.com').setSubject('test').setAudience('issued')
        .setExpirationTime('5m').sign(privateKey);
      return Response.json({ ...tokens, id_token: jwt, refresh_token: 'original', scope: query.get('scope') });
    });
    vi.stubGlobal('fetch', mocked);
    const profile = await login('test-host', undefined, url => {
      query = new URL(url).searchParams;
      expect(query.get('client_id')).toBe('dynamic_agent_client');
      expect(query.get('ext_agent_host_id')).toBe('test-host');
      const target = new URL(query.get('redirect_uri')!);
      expect(target.hostname).toBe('127.0.0.1');
      target.search = 'code=test&client_id=issued&state=' + query.get('state');
      callback = localFetch(target);
    });
    expect((await callback!).ok).toBe(true);
    expect(profile.subject).toBe('test');
    profile.tokens = await refresh(profile);
    expect(profile.tokens.refresh).toBe('rotated');
    expect(await revoke(profile)).toBe(true);
  });

  it('rejects plan access if the returned grant is missing the required scope', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ scope: 'openid email' }));
    await expect(refresh({
      id: 'id', client: 'issued', email: '', subject: 'test',
      tokens: { refresh: 'r', access: 'a', scope: 'chatgpt.tokens.use.direct', expires: 0 },
    })).rejects.toThrow('плана');
  });

  it.runIf(process.platform === 'win32')('protects stored credentials and serializes concurrent writers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'solver-vault-'));
    const path = join(dir, 'accounts.dat');
    try {
      await Promise.all(['one', 'two'].map(id => withVault(path, async vault => {
        vault.profiles.push({ id, client: 'client', email: 'test@example.com', subject: id });
      })));
      expect((await readFile(path)).includes('test@example.com')).toBe(false);
      expect(await withVault(path, async vault => vault.profiles.length)).toBe(2);
    } finally {
      await rm(dir, { recursive: true });
    }
  }, 20_000);
});

describe('ChatGPT inference', () => {
  it('sends explicit effort in the Responses format and omits the model default', () => {
    const messages = [
      { role: 'system' as const, content: 'instructions' },
      { role: 'user' as const, content: 'question' },
    ];
    expect(responsesBody('gpt-6.3-astra', messages, 'max').reasoning).toEqual({ effort: 'max' });
    expect(responsesBody('gpt-6.3-astra', messages)).not.toHaveProperty('reasoning');
  });

  it('keeps images and repair history, and consumes the complete event stream', async () => {
    const body = responsesBody('model', [
      { role: 'system', content: 'instructions' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }] },
      { role: 'assistant', content: 'prior' }, { role: 'user', content: 'repair' },
    ]);
    expect(body).toEqual({ model: 'model', instructions: 'instructions', store: false, stream: true, input: [
      { role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,abc' }] },
      { role: 'assistant', content: 'prior' }, { role: 'user', content: 'repair' },
    ] });
    const data = 'data: {"type":"response.output_text.delta","delta":"ответ"}\r\n\r\n' +
      'data: {"type":"response.completed"}\n\n';
    const stream = new ReadableStream({ start(controller) {
      for (const byte of new TextEncoder().encode(data)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } });
    const mock = vi.fn(async () => new Response(stream));
    vi.stubGlobal('fetch', mock);
    expect(await openai('token', body)).toEqual({ content: 'ответ' });
    expect(mock).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({
      redirect: 'error', body: JSON.stringify(body),
    }));
    await expect(readResponse(new Response(data.split('\r')[0]))).rejects.toThrow('прервано');
  });

  it('keeps only listed models and preserves account ordering', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ models: [
      { slug: 'z', visibility: 'list', display_name: 'Model Z',
        supported_reasoning_levels: [{ effort: 'low' }, 'high', 'extra', 'low'], default_reasoning_level: 'low' },
      { slug: 'hidden', visibility: 'hide' },
      { slug: 'a', visibility: 'list', display_name: 'Model A' },
    ] }));
    expect(await openai('token')).toEqual({ models: [
      { slug: 'z', display_name: 'Model Z', efforts: ['low', 'high'], defaultEffort: 'low' },
      { slug: 'a', display_name: 'Model A' },
    ] });
  });

  it('disconnects the native host on cancellation', async () => {
    const port = {
      disconnect: vi.fn(), postMessage: vi.fn(),
      onDisconnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() },
    };
    vi.stubGlobal('chrome', { runtime: { connectNative: () => port } });
    const request = chatWithAccount({ accountId: 'profile', model: 'test' }, [], 'r');
    expect(cancelAccountRequest('r')).toBe(true);
    await expect(request).rejects.toThrow('отменён');
    expect(port.disconnect).toHaveBeenCalledOnce();
    expect(cancelAccountRequest('r')).toBe(false);
  });
});
