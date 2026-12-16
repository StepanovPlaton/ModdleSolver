import { test, expect, type Page } from '@playwright/test';
import {
  API_BASE,
  API_KEY,
  MODEL,
  MOODLE_URL,
  goToSummary,
  login,
  openExtensionContext,
  openTestCourse,
  screenshot,
  startQuiz,
  submitFromSummary,
} from './helpers';

test('icons are placed on active attempts and no UI appears on summary/review', async () => {
  const e2e = await openExtensionContext();
  const { page } = e2e;
  try {
    await login(page);
    await openTestCourse(page);
    await startQuiz(page, /Тест A/i);

    const group = page.locator('.ms-group').first();
    await group.waitFor({ state: 'visible', timeout: 30_000 });
    await expect(group).toHaveAttribute('data-ms-state', 'unconfigured');
    await expect(group.locator('[data-ms-action="insert"]')).toBeDisabled();

    const placement = await page.evaluate(() => {
      const host = document.getElementById('moodle-solver-root');
      const groupElement = host?.shadowRoot?.querySelector<HTMLElement>('.ms-group');
      const block = document.querySelector<HTMLElement>('.que');
      const flag = block?.querySelector<HTMLElement>('.questionflag');
      if (!groupElement || !block) {
        return { ok: false, reason: 'missing elements' };
      }
      const g = groupElement.getBoundingClientRect();
      const b = block.getBoundingClientRect();
      const f = flag?.getBoundingClientRect();
      const inside =
        g.top >= b.top - 2 && g.right <= b.right + 2 && g.bottom <= b.bottom + 2;
      const overlapsFlag = f
        ? !(g.right <= f.left || g.left >= f.right || g.bottom <= f.top || g.top >= f.bottom)
        : false;
      return { ok: inside && !overlapsFlag && g.width > 0, inside, overlapsFlag };
    });
    expect(placement, JSON.stringify(placement)).toMatchObject({ ok: true });

    await group.locator('[data-ms-action="main"]').first().evaluate((el) => (el as HTMLElement).click());
    const popover = page.locator('.ms-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('Требуется настройка');
    await expect(popover).toContainText('Повторить');
    await screenshot(page, 'stage-04-popover-unconfigured.png');

    await popover.locator('[data-ms-action="close"]').evaluate((el) => (el as HTMLElement).click());
    await expect(popover).toBeHidden();
    await screenshot(page, 'stage-04-attempt-icons-unconfigured.png');

    await goToSummary(page);
    await expect(page.locator('#moodle-solver-root')).toHaveCount(0);
    await screenshot(page, 'stage-04-summary-no-ui.png');

    await submitFromSummary(page);
    await expect(page.locator('#moodle-solver-root')).toHaveCount(0);
    await screenshot(page, 'stage-04-review-no-ui.png');
  } finally {
    await e2e.close();
  }
});

test('multiple questions on one page get independent icon groups', async () => {
  const e2e = await openExtensionContext();
  const { page } = e2e;
  try {
    await login(page);
    const courseId = await openTestCourse(page);
    await startQuiz(page, /Тест B/i);

    await expect(page.locator('.ms-group')).toHaveCount(2);
    await expect(page.locator('#moodle-solver-root')).toHaveAttribute('data-ms-questions', '2');
    const keys = await page.locator('.ms-group').evaluateAll((groups) =>
      groups.map((group) => (group as HTMLElement).dataset.msKey ?? ''),
    );
    expect(new Set(keys).size).toBe(2);
    await screenshot(page, 'stage-04-test-b-two-questions.png');

    await goToSummary(page);
    await sectionClean(page);
    await submitFromSummary(page);
    await sectionClean(page);

    await page.goto(`${MOODLE_URL}/course/view.php?id=${courseId}`);
  } finally {
    await e2e.close();
  }
});

test('minimal UI hides action icons until hover', async () => {
  const e2e = await openExtensionContext({ uiMode: 'minimal' });
  const { page } = e2e;
  try {
    await login(page);
    await openTestCourse(page);
    await startQuiz(page, /Тест A/i);

    await expect(page.locator('#moodle-solver-root')).toHaveAttribute(
      'data-ms-ui-mode',
      'minimal',
    );

    const actionsOpacity = () =>
      page.evaluate(() => {
        const host = document.getElementById('moodle-solver-root');
        const actions = host?.shadowRoot?.querySelector<HTMLElement>('.ms-actions');
        return actions ? getComputedStyle(actions).opacity : null;
      });

    expect(await actionsOpacity()).toBe('0');

    interface CdpNode {
      nodeId: number;
      nodeName: string;
      attributes?: string[];
      children?: CdpNode[];
      shadowRoots?: CdpNode[];
    }

    const client = await page.context().newCDPSession(page);
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const cdpDocument = (await client.send('DOM.getDocument', {
      depth: -1,
      pierce: true,
    })) as { root: CdpNode };

    const findGroup = (node: CdpNode): CdpNode | null => {
      const attributes = node.attributes ?? [];
      for (let index = 0; index < attributes.length; index += 2) {
        if (attributes[index] === 'class' && attributes[index + 1]?.split(/\s+/).includes('ms-group')) {
          return node;
        }
      }
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
        const found = findGroup(child);
        if (found) return found;
      }
      return null;
    };

    const groupNode = findGroup(cdpDocument.root);
    if (!groupNode) {
      throw new Error('question icon group node not found in CDP tree');
    }

    await client.send('CSS.forcePseudoState', {
      nodeId: groupNode.nodeId,
      forcedPseudoClasses: ['hover'],
    });
    await page.waitForTimeout(250);
    expect(await actionsOpacity()).toBe('1');
    await screenshot(page, 'stage-ui-minimal-hover.png');

    await client.send('CSS.forcePseudoState', {
      nodeId: groupNode.nodeId,
      forcedPseudoClasses: [],
    });
    await page.waitForTimeout(250);
    expect(await actionsOpacity()).toBe('0');

    await goToSummary(page);
    await submitFromSummary(page);
  } finally {
    await e2e.close();
  }
});

test('transport errors from the API are shown with retry', async () => {
  const e2e = await openExtensionContext({
    apiKey: 'invalid-test-key',
    apiBase: `${MOODLE_URL}/moodle-solver-missing-api`,
    model: 'test-model',
  });
  const { page } = e2e;
  try {
    await login(page);
    await openTestCourse(page);
    await startQuiz(page, /Тест A/i);

    const group = page.locator('.ms-group').first();
    await expect(group).toHaveAttribute('data-ms-state', 'error', { timeout: 60_000 });

    await group.locator('[data-ms-action="main"]').first().evaluate((el) => (el as HTMLElement).click());
    const popover = page.locator('.ms-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('Повторить');
    await expect(popover).toContainText(/API или модель не найдены|Не удалось|Ошибка/i);
    await screenshot(page, 'stage-04-api-error.png');

    await goToSummary(page);
    await submitFromSummary(page);
  } finally {
    await e2e.close();
  }
});

test('real API returns an answer with an explanation and reload works', async () => {
  test.skip(
    !API_KEY || !API_BASE || !MODEL,
    'Set MOODLE_SOLVER_API_KEY, MOODLE_SOLVER_API_BASE and MOODLE_SOLVER_MODEL to run real API E2E.',
  );

  const e2e = await openExtensionContext({ apiKey: API_KEY, apiBase: API_BASE, model: MODEL });
  const { page } = e2e;
  try {
    await login(page);
    await openTestCourse(page);
    await startQuiz(page, /Тест A/i);

    const group = page.locator('.ms-group').first();
    await expect(group).toHaveAttribute('data-ms-state', 'ready', { timeout: 180_000 });
    await screenshot(page, 'stage-04-ready-icon.png');

    await group.locator('[data-ms-action="main"]').first().evaluate((el) => (el as HTMLElement).click());
    const popover = page.locator('.ms-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('Почему это верно');
    const explanation = await popover.locator('.ms-explanation').innerText();
    expect(explanation.replace('Почему это верно', '').trim().length).toBeGreaterThan(10);
    await expect(popover.locator('[data-ms-action="copy"]')).toHaveCount(0);
    await screenshot(page, 'stage-04-popover-ready.png');

    const reload = popover.locator('[data-ms-action="reload"]');
    await expect(reload).toBeVisible();
    await reload.evaluate((el) => (el as HTMLElement).click());
    await expect(group).toHaveAttribute('data-ms-state', 'ready', { timeout: 180_000 });
    await expect(popover).toContainText('Почему это верно');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#moodle-solver-root').waitFor({ state: 'attached' });
    await expect(page.locator('.ms-group').first()).toHaveAttribute('data-ms-state', 'ready', {
      timeout: 30_000,
    });
  } finally {
    await e2e.close();
  }
});

async function sectionClean(page: Page): Promise<void> {
  await expect(page.locator('#moodle-solver-root')).toHaveCount(0);
}
