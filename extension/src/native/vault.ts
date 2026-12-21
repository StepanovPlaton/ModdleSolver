import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Profile } from './auth';
import { DisplayError } from './openai';

interface Vault {
  host: string;
  profiles: Profile[];
}

function protect(input: Buffer, decrypt: boolean): Buffer {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$data = [Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      "($bytes, $null, 'CurrentUser')",
    '[Console]::Write([Convert]::ToBase64String($data))',
  ].join('\n');
  const exe = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: input.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 10_000,
  });
  if (result.status !== 0 || !result.stdout) throw new DisplayError('Недоступно хранилище сессии Windows.');
  return Buffer.from(result.stdout, 'base64');
}

// A named pipe is an OS-owned lock. Chrome can terminate a host at any time,
// so a lock file left behind after a canceled request would block future refreshes.
async function lock(path: string) {
  const name = '\\\\.\\pipe\\moodle-solver-' + createHash('sha256').update(path).digest('hex');
  for (let attempt = 0; attempt < 400; attempt++) {
    const server = createServer(socket => socket.destroy());
    const acquired = await new Promise<boolean>((resolve, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) =>
        err.code === 'EADDRINUSE' ? resolve(false) : reject(err));
      server.listen(name, () => resolve(true));
    });
    if (acquired) return server;
    await delay(100);
  }
  throw new DisplayError('Хранилище сессии занято. Повторите попытку.');
}

export async function withVault<T>(path: string, run: (vault: Vault) => Promise<T>): Promise<T> {
  const guard = await lock(path);
  try {
    const raw = await readFile(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
      return null;
    });
    const previous = raw && protect(raw, true).toString('utf8');
    const vault: Vault = previous ? JSON.parse(previous) : { host: 'urn:uuid:' + randomUUID(), profiles: [] };
    const result = await run(vault);
    const next = JSON.stringify(vault);
    if (next !== previous) {
      await writeFile(path + '.tmp', protect(Buffer.from(next), false));
      await rename(path + '.tmp', path);
    }
    return result;
  } finally {
    guard.close();
  }
}
