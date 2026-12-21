import { join } from 'node:path';
import type { NativeReply, NativeRequest } from '../shared/chatgpt';
import { login, refresh, revoke, type Profile } from './auth';
import { DisplayError, openai, responsesBody } from './openai';
import { withVault } from './vault';

const path = join(import.meta.dirname, 'accounts.dat');
const accounts = (profiles: Profile[]) => profiles.map(profile => ({
  id: profile.id, label: profile.email + ' · ' + profile.id.slice(0, 6), signedIn: Boolean(profile.tokens),
}));

async function handle(request: NativeRequest): Promise<NativeReply> {
  if (request.type === 'accounts') {
    return withVault(path, async vault => ({ accounts: accounts(vault.profiles) }));
  }
  if (request.type === 'login') {
    const { host, saved } = await withVault(path, async vault => ({
      host: vault.host, saved: vault.profiles.find(p => p.id === request.accountId),
    }));
    if (request.accountId && !saved) throw new DisplayError('Выберите аккаунт заново.');
    const next = await login(host, saved, authorize => send({ authorize }));
    return withVault(path, async vault => {
      const current = vault.profiles.find(p => p.client === next.client);
      if (current && current.subject !== next.subject) throw new DisplayError('Аккаунт не совпадает.');
      if (current) Object.assign(current, next, { id: current.id });
      else vault.profiles.push(next);
      return { accounts: accounts(vault.profiles), accountId: current?.id ?? next.id };
    });
  }
  if (request.type === 'logout') {
    return withVault(path, async vault => {
      const profile = vault.profiles.find(p => p.id === request.accountId);
      if (!profile) throw new DisplayError('Аккаунт не найден.');
      const confirmed = await revoke(profile);
      delete profile.tokens;
      return {
        accounts: accounts(vault.profiles),
        warning: confirmed ? undefined : 'Вы вышли локально. Отзыв доступа не подтверждён. Отключите приложение в настройках ChatGPT.',
      };
    });
  }
  if (request.type !== 'models' && request.type !== 'chat') throw new DisplayError('Неизвестный запрос.');
  const access = await withVault(path, async vault => {
    const profile = vault.profiles.find(p => p.id === request.accountId);
    if (!profile?.tokens) throw new DisplayError('Войдите в ChatGPT в настройках расширения.');
    if (profile.tokens.expires <= Date.now() + 60_000) profile.tokens = await refresh(profile);
    return profile.tokens.access;
  });
  return openai(access, request.type === 'chat'
    ? responsesBody(request.model, request.messages, request.effort)
    : undefined);
}

function send(reply: NativeReply) {
  let data = Buffer.from(JSON.stringify(reply));
  if (data.length >= 1024 * 1024) data = Buffer.from('{"error":"Слишком большой ответ ChatGPT."}');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  process.stdout.write(Buffer.concat([header, data]));
}

// One Chrome port per request. Closing it cancels the host and any pending HTTP call.
const chunks: Buffer[] = [];
let length = 0;
let size = 0;
process.stdin.on('end', () => process.exit());
process.stdin.on('data', (chunk: Buffer) => {
  chunks.push(chunk);
  length += chunk.length;
  if (length < 4) return;
  if (!size) size = Buffer.concat(chunks).readUInt32LE();
  if (!size || size > 32 * 1024 * 1024 || length > size + 4) process.exit(1);
  if (length < size + 4) return;
  const message = Buffer.concat(chunks).subarray(4);
  chunks.length = 0;
  void Promise.resolve().then(() => handle(JSON.parse(message.toString('utf8'))))
    .then(send, error => send({ error: error instanceof DisplayError ? error.message :
      'Ошибка подключения к OpenAI. Проверьте сеть и установку локального модуля.' }));
});
