#!/usr/bin/env node
/**
 * Verifies that the built extension loads in Chromium without manifest errors.
 *
 * Branded Google Chrome 137+ ignores --load-extension, so this script looks for
 * a Playwright/Chromium build first. Set CHROME_BIN to override the executable.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSION_DIR = process.env.MOODLE_SOLVER_EXTENSION_DIR
  ? resolve(process.env.MOODLE_SOLVER_EXTENSION_DIR)
  : fileURLToPath(new URL('../dist', import.meta.url));

function findChromium() {
  if (process.env.CHROME_BIN) {
    return process.env.CHROME_BIN;
  }
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const root = join(local, 'ms-playwright');
    if (existsSync(root)) {
      const builds = readdirSync(root)
        .filter((name) => name.startsWith('chromium-'))
        .sort()
        .reverse();
      for (const build of builds) {
        const candidate = join(root, build, 'chrome-win64', 'chrome.exe');
        if (existsSync(candidate)) {
          return candidate;
        }
        const legacy = join(root, build, 'chrome-win', 'chrome.exe');
        if (existsSync(legacy)) {
          return legacy;
        }
      }
    }
  }
  return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
}

const chrome = findChromium();
const profile = mkdtempSync(join(tmpdir(), 'ms-load-'));
const port = 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(
  chrome,
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--disable-extensions-except=${EXTENSION_DIR}`,
    `--load-extension=${EXTENSION_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);

let stderr = '';
child.stderr.on('data', (chunk) => {
  stderr += String(chunk);
});

let serviceWorker = null;
try {
  for (let attempt = 0; attempt < 30 && !serviceWorker; attempt += 1) {
    await sleep(400);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      serviceWorker = targets.find(
        (target) =>
          target.type === 'service_worker' &&
          typeof target.url === 'string' &&
          target.url.endsWith('/background/service-worker.js'),
      );
    } catch {
      // Browser is still starting.
    }
  }
} finally {
  child.kill();
  await sleep(800);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors on Windows.
  }
}

if (!serviceWorker) {
  console.error('extension load: FAIL - service worker target not found');
  if (stderr.trim()) {
    console.error(stderr.slice(-1500));
  }
  process.exit(1);
}

process.stdout.write(`extension load: OK (${serviceWorker.url})\n`);
