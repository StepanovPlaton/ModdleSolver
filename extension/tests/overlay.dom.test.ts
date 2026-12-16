// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SolverOverlay } from '../src/content/ui/overlay';
import type { ExtractedQuestion, SolveResult } from '../src/shared/types';
import { makeImage, makeQuestion } from './helpers/questions';

const KEY = 'http://127.0.0.1:8000|123|1|hash';

function setup(question: ExtractedQuestion): {
  overlay: SolverOverlay;
  block: HTMLElement;
  callbacks: {
    onReload: ReturnType<typeof vi.fn>;
    onRetry: ReturnType<typeof vi.fn>;
    onInsert: ReturnType<typeof vi.fn>;
    onOpenSettings: ReturnType<typeof vi.fn>;
  };
} {
  document.body.innerHTML = '';
  const form = document.createElement('form');
  form.id = 'responseform';
  const block = document.createElement('div');
  block.id = 'question-123-1';
  block.className = 'que multichoice';
  block.innerHTML = '<div class="content"><div class="qtext"><p>Вопрос</p></div></div>';
  form.append(block);
  document.body.append(form);

  const callbacks = {
    onReload: vi.fn(),
    onRetry: vi.fn(),
    onInsert: vi.fn(),
    onOpenSettings: vi.fn(),
  };
  const overlay = new SolverOverlay(callbacks);

  const rect = {
    top: 100, bottom: 400, left: 100, right: 900, width: 800, height: 300, x: 100, y: 100,
    toJSON: () => ({}),
  };
  block.getBoundingClientRect = () => rect as DOMRect;
  const content = block.querySelector('.content');
  if (content) {
    content.getBoundingClientRect = () => rect as DOMRect;
  }

  overlay.sync([{ block, question }]);
  return { overlay, block, callbacks };
}

const question = makeQuestion({
  kind: 'multichoice-single',
  options: [
    { id: 'o1', text: 'Неверный', imageIds: [] },
    { id: 'o2', text: 'Правильный', imageIds: [] },
  ],
});
question.key = KEY;

const result: SolveResult = {
  kind: 'multichoice-single',
  explanation: 'Потому что правило работает именно так.',
  answer: { kind: 'multichoice-single', optionId: 'o2' },
  model: 'vision-model',
  createdAt: 1,
  incompleteContext: false,
  warnings: [],
};

function shadow(): ShadowRoot {
  const host = document.getElementById('moodle-solver-root');
  if (!host?.shadowRoot) {
    throw new Error('shadow root not found');
  }
  return host.shadowRoot;
}

function button(action: string): HTMLButtonElement {
  const found = shadow().querySelector<HTMLButtonElement>(`[data-ms-action="${action}"]`);
  if (!found) {
    throw new Error(`button ${action} not found`);
  }
  return found;
}

let overlay: SolverOverlay | null = null;

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  overlay?.destroy();
  overlay = null;
});

describe('SolverOverlay', () => {
  it('creates a fixed icon group with accessible labels and a disabled insert button', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    const root = shadow();
    expect(setupResult.overlay.groupCount).toBe(1);
    expect(root.querySelectorAll('.ms-group')).toHaveLength(1);
    expect(button('insert').disabled).toBe(true);
    const main = button('main');
    expect(main.getAttribute('aria-label')).toContain('ожидает очереди');
    expect(main.getAttribute('aria-expanded')).toBe('false');
    expect(setupResult.block.style.position).toBe('');
    expect(setupResult.overlay.host.style.position).toBe('fixed');
    const wrapper = root.querySelector<HTMLElement>('.ms-group');
    expect(wrapper?.style.top).not.toBe('');
    expect(wrapper?.style.right).not.toBe('');
  });

  it('shows the answer and explanation immediately in the popover', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.setState(KEY, { state: 'ready', result });

    const main = button('main');
    expect(main.getAttribute('aria-label')).toBe('Показать ответ и объяснение');
    main.click();

    const root = shadow();
    const popover = root.querySelector<HTMLElement>('.ms-popover');
    expect(popover?.hidden).toBe(false);
    expect(main.getAttribute('aria-expanded')).toBe('true');
    const text = popover?.textContent ?? '';
    expect(text).toContain('Рекомендованный ответ');
    expect(text).toContain('Правильный');
    expect(text).toContain('Почему это верно');
    expect(text).toContain('Потому что правило работает именно так.');
    expect(text).not.toContain('vision-model');
    expect(root.querySelector('.ms-popover-title')?.textContent).toBe('Рекомендованный ответ');
    expect(root.querySelector('.ms-chip')).toBeNull();
    expect(root.querySelector('[data-ms-action="copy"]')).toBeNull();

    const reload = root.querySelector<HTMLElement>('[data-ms-action="reload"]');
    expect(reload).not.toBeNull();
    expect(reload?.getAttribute('aria-label')).toBe('Перезагрузить ответ');
    reload?.click();
    expect(setupResult.callbacks.onReload).toHaveBeenCalledWith(KEY);

    const insert = button('insert');
    expect(insert.disabled).toBe(false);
    insert.click();
    expect(setupResult.callbacks.onInsert).toHaveBeenCalledWith(KEY);
  });

  it('shows the loading title and keeps reload available', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.setState(KEY, { state: 'requesting' });

    button('main').click();
    const root = shadow();
    const popover = root.querySelector<HTMLElement>('.ms-popover');
    const text = popover?.textContent ?? '';
    expect(text).toContain('Запрашиваю ответ у модели');
    expect(text).toContain('Moodle Solver');
    expect(root.querySelector('.ms-popover-title')?.textContent).toBe('Moodle Solver');
    expect(popover?.dataset.msPopoverState).toBe('requesting');
    expect(popover?.style.width).toBe('380px');

    const reload = root.querySelector<HTMLElement>('[data-ms-action="reload"]');
    expect(reload).not.toBeNull();
    reload?.click();
    expect(setupResult.callbacks.onReload).toHaveBeenCalledWith(KEY);
  });

  it('keeps insertion disabled for essay answers', () => {
    const essayQuestion = makeQuestion({ kind: 'essay' });
    essayQuestion.key = KEY;
    const setupResult = setup(essayQuestion);
    overlay = setupResult.overlay;
    overlay.setState(KEY, {
      state: 'ready',
      result: {
        ...result,
        kind: 'essay',
        answer: { kind: 'essay', plan: ['План'], theses: ['Тезис'] },
      },
    });
    expect(button('insert').disabled).toBe(true);
  });

  it('renders an error with retry and settings actions', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.setState(KEY, {
      state: 'unconfigured',
      error: 'Требуется настройка API.',
    });

    const main = button('main');
    expect(main.getAttribute('aria-label')).toContain('Требуется настройка');
    main.click();

    const root = shadow();
    expect(root.querySelector('.ms-popover')?.textContent).toContain('Требуется настройка');
    expect(root.querySelector('.ms-popover')?.textContent).toContain('Повторить');
    expect(root.querySelector('.ms-popover-title')?.textContent).toBe('Требуется настройка');
    expect(root.querySelector('[data-ms-action="reload"]')).not.toBeNull();
    root.querySelector<HTMLElement>('[data-ms-action="settings"]')?.click();
    expect(setupResult.callbacks.onOpenSettings).toHaveBeenCalled();

    root.querySelector<HTMLElement>('[data-ms-action="retry"]')?.click();
    expect(setupResult.callbacks.onRetry).toHaveBeenCalledWith(KEY);
  });

  it('closes the popover on Escape and toggles it with the main icon', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.setState(KEY, { state: 'ready', result });

    const main = button('main');
    main.click();
    expect(shadow().querySelector<HTMLElement>('.ms-popover')?.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(shadow().querySelector<HTMLElement>('.ms-popover')?.hidden).toBe(true);

    main.click();
    main.click();
    expect(shadow().querySelector<HTMLElement>('.ms-popover')?.hidden).toBe(true);
  });

  it('renders image thumbnails for image-only options', () => {
    const imageQuestion = makeQuestion({
      kind: 'multichoice-single',
      options: [{ id: 'o1', text: '[img-1]', imageIds: ['img-1'] }],
      images: [makeImage({ id: 'img-1', role: 'option', ownerId: 'o1' })],
    });
    imageQuestion.key = KEY;
    const setupResult = setup(imageQuestion);
    overlay = setupResult.overlay;
    overlay.setState(KEY, {
      state: 'ready',
      result: {
        ...result,
        answer: { kind: 'multichoice-single', optionId: 'o1' },
      },
    });
    button('main').click();
    const thumb = shadow().querySelector<HTMLImageElement>('.ms-thumb');
    expect(thumb?.src).toContain('data:image/png');
  });

  it('suppresses success notices in minimal mode but keeps errors', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.setUiMode('minimal');
    const notice = shadow().querySelector<HTMLElement>('.ms-notice');
    overlay.showNotice(KEY, 'Ответ подставлен', true);
    expect(notice?.classList.contains('visible')).toBe(false);

    overlay.showNotice(KEY, 'Не удалось подставить ответ', false);
    expect(notice?.classList.contains('visible')).toBe(true);
    expect(notice?.classList.contains('error')).toBe(true);
  });

  it('applies the selected UI mode to the host', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    expect(setupResult.overlay.host.dataset.msUiMode).toBe('standard');
    setupResult.overlay.setUiMode('minimal');
    expect(setupResult.overlay.host.dataset.msUiMode).toBe('minimal');
    setupResult.overlay.setUiMode('standard');
    expect(setupResult.overlay.host.dataset.msUiMode).toBe('standard');
  });

  it('removes groups when questions disappear', () => {
    const setupResult = setup(question);
    overlay = setupResult.overlay;
    overlay.sync([]);
    expect(overlay.groupCount).toBe(0);
    expect(shadow().querySelectorAll('.ms-group')).toHaveLength(0);
  });
});
