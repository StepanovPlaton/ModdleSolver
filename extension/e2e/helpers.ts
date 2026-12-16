import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const MOODLE_URL = (process.env.MOODLE_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
export const STUDENT_USER = process.env.MOODLE_STUDENT ?? 'student';
export const STUDENT_PASSWORD = process.env.MOODLE_STUDENT_PASSWORD ?? 'Student123!';
export const API_KEY =
  process.env.MOODLE_SOLVER_API_KEY ?? process.env.OPENAI_API_KEY ?? '';
export const API_BASE = process.env.MOODLE_SOLVER_API_BASE ?? '';
export const MODEL = process.env.MOODLE_SOLVER_MODEL ?? '';
export const EXTENSION_PATH = resolve(process.cwd(), 'dist-e2e');
export const ASSETS_DIR = resolve(process.cwd(), 'test-results', 'screenshots');

export function findChromium(): string | undefined {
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
        for (const sub of ['chrome-win64', 'chrome-win']) {
          const candidate = join(root, build, sub, 'chrome.exe');
          if (existsSync(candidate)) {
            return candidate;
          }
        }
      }
    }
  }
  return undefined;
}

export interface E2EContext {
  context: BrowserContext;
  page: Page;
  extensionId: string;
  profileDir: string;
  close: () => Promise<void>;
}

export async function openExtensionContext(options: {
  apiKey?: string;
  apiBase?: string;
  model?: string;
  uiMode?: 'standard' | 'minimal';
} = {}): Promise<E2EContext> {
  if (!existsSync(join(EXTENSION_PATH, 'manifest.json'))) {
    throw new Error('dist-e2e is missing; run npm run build:e2e');
  }

  const executablePath = findChromium();
  const profileDir = mkdtempSync(join(tmpdir(), 'ms-e2e-'));
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    executablePath,
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
    ],
  });

  let worker = context.serviceWorkers()[0];
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  }
  const extensionId = new URL(worker.url()).host;

  await worker.evaluate(
    async (config) => {
      const settings = {
        apiBaseUrl: config.apiBase,
        model: config.model,
        // The test manifest injects the content script statically; keep the
        // dynamic registration list empty to avoid double injection.
        moodleSites: [],
        autoInsert: false,
        uiMode: config.uiMode,
      };
      await chrome.storage.local.set({ ms_settings: settings });
      if (config.apiKey) {
        await chrome.storage.local.set({ ms_api_key: config.apiKey });
      } else {
        await chrome.storage.local.remove('ms_api_key');
      }
    },
    {
      apiKey: options.apiKey ?? '',
      apiBase: options.apiBase ?? '',
      model: options.model ?? '',
      uiMode: options.uiMode ?? 'standard',
    },
  );

  const page = await context.newPage();
  page.setDefaultTimeout(20_000);

  return {
    context,
    page,
    extensionId,
    profileDir,
    close: async () => {
      await context.close();
      try {
        rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // Windows may still hold some profile files briefly.
      }
    },
  };
}

export async function login(page: Page): Promise<void> {
  await page.goto(`${MOODLE_URL}/login/index.php`, { waitUntil: 'domcontentloaded' });
  await page.fill('#username', STUDENT_USER);
  await page.fill('#password', STUDENT_PASSWORD);
  await page.locator('#loginbtn').click();
  await page.waitForURL(/\/my\//, { timeout: 20_000, waitUntil: 'domcontentloaded' });
}

export async function openTestCourse(page: Page): Promise<string> {
  await page.goto(`${MOODLE_URL}/course/index.php?mycourses=1`, { waitUntil: 'domcontentloaded' });
  const link = page.getByRole('link', { name: /Moodle Solver Test Course/i }).first();
  const href = await link.getAttribute('href');
  if (!href) {
    throw new Error('course link href not found');
  }
  await page.goto(new URL(href, MOODLE_URL).href, { waitUntil: 'domcontentloaded' });
  const match = page.url().match(/course\/view\.php\?id=(\d+)/);
  if (!match?.[1]) {
    throw new Error(`course id not found in URL: ${page.url()}`);
  }
  return match[1];
}

export async function startQuiz(page: Page, quizName: RegExp): Promise<void> {
  const quizLink = page.getByRole('link', { name: quizName }).first();
  const href = await quizLink.getAttribute('href');
  if (!href) {
    throw new Error(`quiz link not found: ${quizName}`);
  }
  await page.goto(new URL(href, MOODLE_URL).href, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/mod\/quiz\/view\.php/, { waitUntil: 'domcontentloaded' });
  const continueLink = page.locator('a[href*="/mod/quiz/attempt.php?attempt="]').first();
  const startForm = page.locator('form[action$="startattempt.php"]').first();
  if ((await continueLink.count()) > 0) {
    const href = await continueLink.getAttribute('href');
    if (!href) {
      throw new Error('continue attempt link has no href');
    }
    await page.goto(new URL(href, MOODLE_URL).href, { waitUntil: 'domcontentloaded' });
  } else if ((await startForm.count()) > 0) {
    // Submit the start form directly: Moodle's preflight JS/modal is not part
    // of what this extension test verifies, and form.submit() is deterministic.
    await startForm.evaluate((form) => (form as HTMLFormElement).submit());
    await page.waitForURL(/mod\/quiz\/attempt\.php/, {
      timeout: 30_000,
      waitUntil: 'domcontentloaded',
    });
  } else {
    throw new Error('neither start nor continue attempt control found');
  }
  await page.locator('#moodle-solver-root').waitFor({ state: 'attached', timeout: 30_000 });
}

export async function goToSummary(page: Page): Promise<void> {
  const link = page.locator('a.endtestlink').first();
  const href = await link.getAttribute('href');
  if (!href) {
    throw new Error('finish attempt link has no href');
  }
  await page.goto(new URL(href, MOODLE_URL).href, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/mod\/quiz\/summary\.php/, { waitUntil: 'domcontentloaded' });
}

export async function submitFromSummary(page: Page): Promise<void> {
  await page.evaluate(() => {
    const form = document.querySelector<HTMLFormElement>('form[action*="processattempt.php"]');
    if (!form) {
      throw new Error('summary form not found');
    }
    if (!form.querySelector('input[name="finishattempt"]')) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'finishattempt';
      input.value = '1';
      form.append(input);
    }
    form.submit();
  });

  await page.waitForURL(/mod\/quiz\/review\.php/, {
    timeout: 30_000,
    waitUntil: 'domcontentloaded',
  });
}

export async function finishAttempt(page: Page): Promise<void> {
  await goToSummary(page);
  await submitFromSummary(page);
}

export async function overlayState(page: Page): Promise<string | null> {
  return page
    .locator('#moodle-solver-root .ms-group')
    .first()
    .getAttribute('data-ms-state');
}

export async function ensureAssetsDir(): Promise<void> {
  mkdirSync(ASSETS_DIR, { recursive: true });
}

export async function screenshot(page: Page, name: string): Promise<void> {
  await ensureAssetsDir();
  await page.screenshot({ path: join(ASSETS_DIR, name), fullPage: false });
}
