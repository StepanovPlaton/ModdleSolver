import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { DisplayError, resource } from './openai';

const issuer = 'https://auth.openai.com';
const oauth = issuer + '/api/accounts/oauth/';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'));
const dynamic = 'dynamic_agent_client';
const random = () => randomBytes(32).toString('base64url');

interface Tokens {
  access: string;
  refresh: string;
  expires: number;
  scope: string;
}

export interface Profile {
  id: string;
  client: string;
  subject: string;
  email: string;
  tokens?: Tokens;
}

export function parseCallback(params: URLSearchParams, state: string, saved?: string) {
  if (params.get('state') !== state || params.has('error')) {
    throw new DisplayError('Вход отменён или не подтверждён.');
  }
  const client = params.get('client_id') ?? saved;
  const code = params.get('code');
  if (!code || !client || client === dynamic || (saved && saved !== client)) {
    throw new DisplayError('Не удалось подтвердить регистрацию OpenAI.');
  }
  return { client, code };
}

async function authorize(host: string, saved: Profile | undefined, open: (url: string) => void) {
  const state = random();
  const nonce = random();
  const verifier = random();
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new DisplayError('Нет локального порта для входа.');
  const redirect = 'http://127.0.0.1:' + address.port + '/auth/callback';
  const query = new URLSearchParams({
    client_id: saved?.client ?? dynamic,
    ...(!saved && { agent_name_hint: 'Moodle Solver' }),
    ext_agent_host_id: host,
    response_type: 'code', redirect_uri: redirect, resource,
    scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    state, nonce, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const params = await new Promise<URLSearchParams>((resolve, reject) => {
      timer = setTimeout(() => reject(new DisplayError('Истекло время входа. Повторите попытку.')), 300_000);
      server.on('request', (req, res) => {
        const path = req.url ?? '/';
        const url = URL.canParse(path, redirect) ? new URL(path, redirect) : null;
        if (!url || req.method !== 'GET' || req.headers.host !== url.host ||
            url.origin + url.pathname !== redirect || url.searchParams.get('state') !== state) {
          res.writeHead(400).end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer', Connection: 'close',
        }).end('Вернитесь в настройки Moodle Solver, чтобы проверить результат входа. Эту вкладку можно закрыть.');
        resolve(url.searchParams);
      });
      open(issuer + '/api/accounts/authorize?' + query);
    });
    return { ...parseCallback(params, state, saved?.client), verifier, redirect, nonce };
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

async function exchange(client: string, fields: Record<string, string>, previousScope?: string) {
  const response = await fetch(oauth + 'token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ client_id: client, resource, ...fields }),
  });
  if (!response.ok) throw new DisplayError('Не удалось получить доступ. Войдите в ChatGPT заново в настройках.');
  const data = await response.json() as {
    access_token: string; refresh_token: string; id_token: string;
    expires_in: number; scope?: string; token_type: string;
  };
  const scope = data.scope ?? previousScope ?? '';
  if (!scope.split(/\s+/).includes('chatgpt.tokens.use.direct')) {
    throw new DisplayError('Разрешите использование плана ChatGPT при входе.');
  }
  if (!data.access_token || !data.refresh_token || !(data.expires_in > 0) || data.token_type?.toLowerCase() !== 'bearer') {
    throw new DisplayError('OpenAI не предоставил обновляемую сессию.');
  }
  return {
    idToken: data.id_token,
    tokens: { access: data.access_token, refresh: data.refresh_token, scope, expires: Date.now() + data.expires_in * 1000 },
  };
}

export async function login(host: string, saved: Profile | undefined, open: (url: string) => void): Promise<Profile> {
  const { client, code, verifier, redirect, nonce } = await authorize(host, saved, open);
  const { tokens, idToken } = await exchange(client, {
    grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect,
  });
  const { payload } = await jwtVerify(idToken, keys, {
    algorithms: ['RS256'], issuer, audience: client, requiredClaims: ['exp', 'sub', 'nonce'],
  }).catch(() => { throw new DisplayError('Не удалось проверить подпись или срок действия сессии OpenAI.'); });
  if (!payload.sub || nonce !== payload.nonce || (saved && saved.subject !== payload.sub)) {
    throw new DisplayError('Аккаунт OpenAI не совпадает с выбранным. Повторите вход.');
  }
  const email = typeof payload.email === 'string' ? payload.email : 'ChatGPT';
  return { client, subject: payload.sub, email, id: saved?.id ?? randomUUID(), tokens };
}

export async function refresh(profile: Profile) {
  if (!profile.tokens) throw new DisplayError('Войдите в ChatGPT в настройках.');
  const { tokens } = await exchange(profile.client, {
    grant_type: 'refresh_token', refresh_token: profile.tokens.refresh,
  }, profile.tokens.scope);
  return tokens;
}

export async function revoke(profile: Profile) {
  if (!profile.tokens) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await delay(500);
    const response = await fetch(oauth + 'revoke', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      body: new URLSearchParams({
        token: profile.tokens.refresh, token_type_hint: 'refresh_token', client_id: profile.client,
      }),
    }).catch(() => null);
    if (response?.status === 200) return true;
    if (response && response.status < 500) break;
  }
  return false;
}
