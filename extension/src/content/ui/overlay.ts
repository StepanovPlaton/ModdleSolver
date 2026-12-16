import type { UiMode } from '../../shared/settings';
import type { ExtractedQuestion, QuestionImageRef, SolveResult } from '../../shared/types';
import { hashString } from '../extract/key';
import { supportsInsertion } from '../insert';
import {
  answerTitle,
  optionImages,
  optionText,
  stemText,
} from './format';

export type SolveState = 'queued' | 'requesting' | 'ready' | 'error' | 'canceled' | 'unconfigured';

export interface QuestionEntry {
  block: HTMLElement;
  question: ExtractedQuestion;
}

export interface OverlayCallbacks {
  onReload: (questionKey: string) => void;
  onRetry: (questionKey: string) => void;
  onInsert: (questionKey: string) => void;
  onOpenSettings: () => void;
}

export interface StatePatch {
  state?: SolveState;
  result?: SolveResult;
  error?: string;
}

interface Group {
  key: string;
  block: HTMLElement;
  question: ExtractedQuestion;
  state: SolveState;
  result?: SolveResult;
  error?: string;
  wrapper: HTMLDivElement;
  mainButton: HTMLButtonElement;
  insertButton: HTMLButtonElement;
  badge: HTMLSpanElement;
  live: HTMLSpanElement;
  notice: HTMLSpanElement;
  popover: HTMLDivElement;
  popoverBody: HTMLDivElement;
  noticeTimer: ReturnType<typeof setTimeout> | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS: Record<string, string[]> = {
  bulb: [
    'M9 18h6',
    'M10 22h4',
    'M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2Z',
  ],
  insert: ['M20 6 9 17l-5-5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  refresh: ['M20 11a8 8 0 1 0-2 6', 'M20 4v7h-7'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21h-4v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.1 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2.8v-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.9L4.1 7 6.9 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.9h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.9 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.1v4h-.1a1.7 1.7 0 0 0-1.7 1Z'],
};

function icon(name: keyof typeof ICON_PATHS): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const pathData of ICON_PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
  }
  return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.ms-group {
  position: fixed;
  display: flex;
  align-items: center;
  gap: 4px;
  pointer-events: auto;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.ms-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid rgba(15, 23, 42, 0.14);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(6px);
  transition: opacity 0.15s ease;
}
:host([data-ms-ui-mode="minimal"]) .ms-actions { opacity: 0; }
:host([data-ms-ui-mode="minimal"]) .ms-group:hover .ms-actions { opacity: 1; }
:host([data-ms-ui-mode="minimal"]) .ms-group:has(:focus-visible) .ms-actions { opacity: 1; }
@media (hover: none) {
  :host([data-ms-ui-mode="minimal"]) .ms-actions { opacity: 1; }
}
.ms-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #334155;
  cursor: pointer;
}
.ms-btn:hover { background: rgba(37, 99, 235, 0.12); color: #1d4ed8; }
.ms-btn:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
.ms-btn[disabled] { opacity: 0.38; cursor: default; }
.ms-btn[disabled]:hover { background: transparent; color: #334155; }
.ms-btn-main.ms-state-ready { color: #1d4ed8; }
.ms-btn-main.ms-state-error { color: #b91c1c; }
.ms-btn-main.ms-state-unconfigured { color: #b45309; }
.ms-btn-main.ms-state-canceled { color: #64748b; }
.ms-btn-main.ms-state-requesting svg, .ms-btn-main.ms-state-queued svg { animation: ms-pulse 1.4s ease-in-out infinite; }
.ms-badge {
  position: absolute;
  top: -2px;
  right: -2px;
  min-width: 13px;
  height: 13px;
  padding: 0 3px;
  border-radius: 999px;
  background: #b45309;
  color: #fff;
  font-size: 9px;
  line-height: 13px;
  text-align: center;
  font-weight: 700;
  display: none;
}
.ms-badge.visible { display: block; }
.ms-btn-main[data-state="error"] .ms-badge { background: #b91c1c; }
.ms-spinner {
  width: 13px;
  height: 13px;
  margin-left: 2px;
  border-radius: 50%;
  border: 2px solid rgba(37, 99, 235, 0.25);
  border-top-color: #2563eb;
  animation: ms-spin 0.8s linear infinite;
}
.ms-live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.ms-notice {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #047857;
  color: #fff;
  font-size: 11px;
  opacity: 0;
  transition: opacity 0.15s ease;
  pointer-events: none;
  white-space: nowrap;
}
.ms-notice.visible { opacity: 1; }
.ms-notice.error { background: #b91c1c; }
.ms-popover {
  position: fixed;
  max-height: min(70vh, 520px);
  overflow: auto;
  border-radius: 12px;
  background: #ffffff;
  color: #0f172a;
  border: 1px solid rgba(15, 23, 42, 0.16);
  box-shadow: 0 18px 48px rgba(15, 23, 42, 0.28);
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  pointer-events: auto;
  z-index: 1;
}
.ms-popover[hidden] { display: none; }
.ms-popover-body { padding: 14px 16px 16px; }
.ms-popover-head { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 10px; }
.ms-popover-head-actions { display: flex; align-items: center; gap: 2px; }
.ms-popover-title { flex: 1; font-size: 15px; font-weight: 700; }
.ms-answer { margin-bottom: 12px; }
.ms-answer-main { font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
.ms-answer-list { margin: 4px 0 0; padding-left: 18px; }
.ms-answer-list li { margin: 3px 0; overflow-wrap: anywhere; }
.ms-option { display: flex; gap: 8px; align-items: flex-start; margin: 4px 0; }
.ms-option-text { flex: 1; overflow-wrap: anywhere; }
.ms-thumb {
  display: block;
  max-width: 220px;
  max-height: 140px;
  border-radius: 6px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #fff;
}
.ms-thumbs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.ms-pairs { width: 100%; border-collapse: collapse; margin-top: 4px; }
.ms-pairs td { padding: 3px 6px 3px 0; vertical-align: top; overflow-wrap: anywhere; }
.ms-pairs td.ms-arrow { width: 18px; color: #64748b; text-align: center; }
.ms-explanation { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(15, 23, 42, 0.1); }
.ms-section-title { margin: 0 0 4px; font-size: 13px; font-weight: 700; color: #334155; }
.ms-explanation p { margin: 0 0 6px; overflow-wrap: anywhere; }
.ms-warning {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
  font-size: 12px;
}
.ms-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgba(15, 23, 42, 0.1);
}
.ms-action {
  border: 1px solid rgba(15, 23, 42, 0.18);
  border-radius: 8px;
  background: #fff;
  color: #1e293b;
  padding: 5px 10px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.ms-action:hover { background: #f1f5f9; }
.ms-action:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
.ms-action.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.ms-action.primary:hover { background: #1d4ed8; }
.ms-status { display: flex; align-items: center; gap: 8px; color: #334155; }
.ms-status-text { flex: 1; }
.ms-essay-section { margin-top: 8px; }
.ms-essay-section ul, .ms-essay-section ol { margin: 3px 0 0; padding-left: 20px; }
.ms-essay-section li { margin: 2px 0; overflow-wrap: anywhere; }
@keyframes ms-spin { to { transform: rotate(360deg); } }
@keyframes ms-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
@media (prefers-color-scheme: dark) {
  .ms-actions { background: rgba(15, 23, 42, 0.94); border-color: rgba(148, 163, 184, 0.35); }
  .ms-btn { color: #cbd5e1; }
  .ms-btn-main.ms-state-ready { color: #93c5fd; }
  .ms-popover { background: #0f172a; color: #e2e8f0; border-color: rgba(148, 163, 184, 0.35); }
  .ms-section-title { color: #cbd5e1; }
  .ms-explanation, .ms-footer { border-top-color: rgba(148, 163, 184, 0.25); }
  .ms-warning { background: #451a03; border-color: #b45309; color: #fcd34d; }
  .ms-action { background: #1e293b; border-color: rgba(148, 163, 184, 0.35); color: #e2e8f0; }
  .ms-action:hover { background: #334155; }
  .ms-action.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  .ms-status { color: #cbd5e1; }
}
`;

export class SolverOverlay {
  readonly host: HTMLElement;
  private readonly root: ShadowRoot;
  private readonly callbacks: OverlayCallbacks;
  private uiMode: UiMode = 'standard';
  private readonly groups = new Map<string, Group>();
  private readonly expanded = new Set<string>();
  private rafId = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(callbacks: OverlayCallbacks) {
    this.callbacks = callbacks;
    this.host = element('div');
    this.host.id = 'moodle-solver-root';
    this.host.dataset.moodleSolver = '1';
    this.host.dataset.msUiMode = 'standard';
    this.host.style.position = 'fixed';
    this.host.style.inset = '0';
    this.host.style.zIndex = '1040';
    this.host.style.pointerEvents = 'none';
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.root.append(style);
    document.body.append(this.host);

    document.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('scroll', this.scheduleReposition, true);
    window.addEventListener('resize', this.scheduleReposition);
    this.root.addEventListener('click', this.onClick);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleReposition());
      this.resizeObserver.observe(document.body);
    }
  }

  get groupCount(): number {
    return this.groups.size;
  }

  setUiMode(mode: UiMode): void {
    this.uiMode = mode;
    this.host.dataset.msUiMode = mode;
  }

  isPopoverOpen(questionKey: string): boolean {
    return this.expanded.has(questionKey);
  }

  getState(questionKey: string): SolveState | null {
    return this.groups.get(questionKey)?.state ?? null;
  }

  getQuestion(questionKey: string): ExtractedQuestion | null {
    return this.groups.get(questionKey)?.question ?? null;
  }

  sync(entries: QuestionEntry[]): void {
    const currentKeys = new Set(entries.map((entry) => entry.question.key));
    for (const [key, group] of this.groups) {
      if (!currentKeys.has(key)) {
        group.wrapper.remove();
        if (group.noticeTimer) {
          clearTimeout(group.noticeTimer);
        }
        this.groups.delete(key);
        this.expanded.delete(key);
      }
    }

    for (const entry of entries) {
      const existing = this.groups.get(entry.question.key);
      if (existing) {
        existing.block = entry.block;
        existing.question = entry.question;
        this.resizeObserver?.observe(entry.block);
        if (this.expanded.has(existing.key)) {
          this.renderPopover(existing);
        }
        continue;
      }
      this.createGroup(entry);
    }

    this.host.dataset.msQuestions = String(this.groups.size);
    this.reposition();
  }

  setState(questionKey: string, patch: StatePatch): void {
    const group = this.groups.get(questionKey);
    if (!group) {
      return;
    }
    if (patch.state !== undefined) {
      group.state = patch.state;
    }
    if (patch.result !== undefined) {
      group.result = patch.result;
    }
    if (patch.error !== undefined) {
      group.error = patch.error;
    }
    this.updateGroupAppearance(group);
    if (this.expanded.has(questionKey)) {
      this.renderPopover(group);
    }
    this.positionGroup(group);
  }

  setQuestion(questionKey: string, question: ExtractedQuestion): void {
    const group = this.groups.get(questionKey);
    if (!group) {
      return;
    }
    group.question = question;
    if (this.expanded.has(questionKey)) {
      this.renderPopover(group);
    }
  }

  showNotice(questionKey: string, text: string, ok: boolean): void {
    if (this.uiMode === 'minimal' && ok) {
      return;
    }
    const group = this.groups.get(questionKey);
    if (!group) {
      return;
    }
    group.notice.textContent = text;
    group.notice.classList.toggle('error', !ok);
    group.notice.classList.add('visible');
    if (group.noticeTimer) {
      clearTimeout(group.noticeTimer);
    }
    group.noticeTimer = setTimeout(() => {
      group.notice.classList.remove('visible');
      group.noticeTimer = null;
    }, ok ? 1_600 : 3_000);
  }

  closeAll(): void {
    for (const key of Array.from(this.expanded)) {
      this.closePopover(key, false);
    }
  }

  reposition(): void {
    for (const group of this.groups.values()) {
      this.positionGroup(group);
      if (this.expanded.has(group.key)) {
        this.positionPopover(group);
      }
    }
  }

  destroy(): void {
    document.removeEventListener('keydown', this.onKeyDown, true);
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    document.removeEventListener('scroll', this.scheduleReposition, true);
    window.removeEventListener('resize', this.scheduleReposition);
    this.root.removeEventListener('click', this.onClick);
    this.resizeObserver?.disconnect();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
    }
    for (const group of this.groups.values()) {
      if (group.noticeTimer) {
        clearTimeout(group.noticeTimer);
      }
    }
    this.groups.clear();
    this.expanded.clear();
    this.host.remove();
  }

  private createGroup(entry: QuestionEntry): void {
    const { question } = entry;
    const key = question.key;
    const wrapper = element('div', 'ms-group');
    wrapper.dataset.msKey = key;
    wrapper.dataset.msKind = question.kind;

    const actions = element('div', 'ms-actions');

    const mainButton = element('button', 'ms-btn ms-btn-main');
    mainButton.type = 'button';
    mainButton.dataset.msAction = 'main';
    const popoverId = `ms-popover-${hashString(key).slice(0, 10)}`;
    mainButton.setAttribute('aria-controls', popoverId);
    mainButton.append(icon('bulb'));

    const badge = element('span', 'ms-badge', '!');
    badge.setAttribute('aria-hidden', 'true');
    mainButton.append(badge);

    const insertButton = element('button', 'ms-btn ms-btn-insert');
    insertButton.type = 'button';
    insertButton.dataset.msAction = 'insert';
    insertButton.disabled = true;
    insertButton.title = 'Подстановка станет доступна после получения ответа';
    insertButton.setAttribute('aria-label', 'Подстановка ответа пока недоступна');
    insertButton.append(icon('insert'));

    actions.append(mainButton, insertButton);

    const live = element('span', 'ms-live');
    live.setAttribute('aria-live', 'polite');

    const notice = element('span', 'ms-notice');
    notice.setAttribute('aria-live', 'polite');

    const popover = element('div', 'ms-popover');
    popover.id = popoverId;
    popover.hidden = true;
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Ответ и объяснение');
    popover.tabIndex = -1;
    const popoverBody = element('div', 'ms-popover-body');
    popover.append(popoverBody);

    wrapper.append(actions, popover, live, notice);
    this.root.append(wrapper);

    const group: Group = {
      key,
      block: entry.block,
      question,
      state: 'queued',
      wrapper,
      mainButton,
      insertButton,
      badge,
      live,
      notice,
      popover,
      popoverBody,
      noticeTimer: null,
    };
    this.groups.set(key, group);
    this.resizeObserver?.observe(entry.block);
    this.updateGroupAppearance(group);
    this.renderPopover(group);
    this.positionGroup(group);
  }

  private updateGroupAppearance(group: Group): void {
    const state = group.state;
    group.mainButton.dataset.state = state;
    group.mainButton.className = `ms-btn ms-btn-main ms-state-${state}`;
    group.wrapper.dataset.msState = state;
    group.mainButton.setAttribute('aria-expanded', String(this.expanded.has(group.key)));
    group.badge.classList.toggle(
      'visible',
      state === 'error' || state === 'unconfigured' ||
        (state === 'ready' && Boolean(group.result?.incompleteContext || group.question.incompleteContext)),
    );

    const label = this.labelFor(group);
    group.mainButton.setAttribute('aria-label', label);
    group.mainButton.title = label;
    group.live.textContent = label;

    const canInsert =
      state === 'ready' &&
      Boolean(group.result) &&
      supportsInsertion(group.result?.kind ?? group.question.kind);
    group.insertButton.disabled = !canInsert;
    group.insertButton.title = canInsert
      ? 'Подставить ответ в форму'
      : 'Подстановка недоступна для этого типа или состояния';
    group.insertButton.setAttribute(
      'aria-label',
      canInsert ? 'Подставить рекомендованный ответ в форму' : 'Подстановка ответа недоступна',
    );
  }

  private labelFor(group: Group): string {
    switch (group.state) {
      case 'queued':
        return 'Ответ ожидает очереди. Открыть подробности';
      case 'requesting':
        return 'Запрашиваю ответ у модели. Открыть подробности';
      case 'ready':
        return group.result?.incompleteContext || group.question.incompleteContext
          ? 'Показать ответ и объяснение. Контекст неполный'
          : 'Показать ответ и объяснение';
      case 'error':
        return 'Ошибка получения ответа. Открыть подробности';
      case 'canceled':
        return 'Запрос отменён. Открыть подробности';
      case 'unconfigured':
        return 'Требуется настройка API. Открыть подробности';
    }
  }

  private onClick = (event: Event): void => {
    const path = event.composedPath();
    const actionElement = path.find(
      (node): node is HTMLElement => node instanceof HTMLElement && node.dataset.msAction !== undefined,
    );
    if (!actionElement) {
      return;
    }
    const groupElement = path.find(
      (node): node is HTMLElement => node instanceof HTMLElement && node.classList.contains('ms-group'),
    );
    const key = groupElement?.dataset.msKey;
    if (!key) {
      return;
    }
    const group = this.groups.get(key);
    if (!group) {
      return;
    }

    switch (actionElement.dataset.msAction) {
      case 'main':
        if (this.expanded.has(key)) {
          this.closePopover(key, true);
        } else {
          this.openPopover(key);
        }
        break;
      case 'close':
        this.closePopover(key, true);
        break;
      case 'insert':
        this.callbacks.onInsert(key);
        if (event instanceof MouseEvent && event.detail > 0) {
          actionElement.blur();
        }
        break;
      case 'reload':
        this.callbacks.onReload(key);
        break;
      case 'retry':
        this.callbacks.onRetry(key);
        break;
      case 'settings':
        this.callbacks.onOpenSettings();
        break;
      default:
        break;
    }
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return;
    }
    const openKeys = Array.from(this.expanded);
    const last = openKeys[openKeys.length - 1];
    if (last) {
      event.stopPropagation();
      this.closePopover(last, true);
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    const path = event.composedPath();
    const insideGroup = path.some(
      (node) => node instanceof HTMLElement && (node.classList.contains('ms-group') || node === this.host),
    );
    if (!insideGroup) {
      this.closeAll();
    }
  };

  private scheduleReposition = (): void => {
    if (this.rafId) {
      return;
    }
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.reposition();
    });
  };

  private openPopover(key: string): void {
    const group = this.groups.get(key);
    if (!group) {
      return;
    }
    this.expanded.add(key);
    group.popover.hidden = false;
    group.mainButton.setAttribute('aria-expanded', 'true');
    this.renderPopover(group);
    this.positionPopover(group);
    group.popover.focus({ preventScroll: true });
  }

  private closePopover(key: string, restoreFocus: boolean): void {
    const group = this.groups.get(key);
    if (!group) {
      return;
    }
    this.expanded.delete(key);
    group.popover.hidden = true;
    group.mainButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      group.mainButton.focus({ preventScroll: true });
    }
  }

  private positionGroup(group: Group): void {
    const blockRect = group.block.getBoundingClientRect();
    const content = group.block.querySelector('.content');
    const contentRect = content?.getBoundingClientRect() ?? blockRect;
    const visible = blockRect.bottom > 0 && blockRect.top < window.innerHeight && blockRect.width > 0;
    group.wrapper.style.display = visible ? 'flex' : 'none';
    if (!visible) {
      return;
    }
    const anchorTop = Math.max(blockRect.top, contentRect.top);
    const top = Math.max(4, Math.min(window.innerHeight - 44, anchorTop + 6));
    const right = Math.max(6, Math.min(window.innerWidth - 44, window.innerWidth - blockRect.right + 6));
    group.wrapper.style.top = `${Math.round(top)}px`;
    group.wrapper.style.right = `${Math.round(right)}px`;
    group.wrapper.style.left = 'auto';
  }

  private positionPopover(group: Group): void {
    if (group.popover.hidden) {
      return;
    }
    const wrapperRect = group.wrapper.getBoundingClientRect();
    const width = Math.min(380, Math.max(240, window.innerWidth - 24));
    group.popover.style.width = `${width}px`;
    const left = Math.min(
      Math.max(12, wrapperRect.right - width),
      Math.max(12, window.innerWidth - width - 12),
    );
    let top = wrapperRect.bottom + 8;
    const height = group.popover.offsetHeight || 240;
    if (top + height > window.innerHeight - 12) {
      top = Math.max(12, wrapperRect.top - height - 8);
    }
    group.popover.style.left = `${Math.round(left)}px`;
    group.popover.style.right = 'auto';
    group.popover.style.top = `${Math.round(top)}px`;
  }

  private renderPopover(group: Group): void {
    const body = group.popoverBody;
    body.replaceChildren();
    group.popover.dataset.msPopoverState = group.state;

    const head = element('div', 'ms-popover-head');
    const title = element('div', 'ms-popover-title', this.popoverTitle(group));
    const headActions = element('div', 'ms-popover-head-actions');

    const reload = element('button', 'ms-btn');
    reload.type = 'button';
    reload.dataset.msAction = 'reload';
    reload.setAttribute('aria-label', 'Перезагрузить ответ');
    reload.title = 'Перезагрузить ответ';
    reload.append(icon('refresh'));
    headActions.append(reload);

    const close = element('button', 'ms-btn');
    close.type = 'button';
    close.dataset.msAction = 'close';
    close.setAttribute('aria-label', 'Закрыть');
    close.append(icon('close'));
    headActions.append(close);
    head.append(title, headActions);
    body.append(head);

    if (group.state === 'ready' && group.result) {
      this.renderReady(group, body);
    } else {
      this.renderNonReady(group, body);
    }

    this.positionPopover(group);
  }

  private popoverTitle(group: Group): string {
    if (group.state === 'ready' && group.result) {
      return answerTitle(group.result);
    }
    if (group.state === 'error') {
      return 'Не удалось получить ответ';
    }
    if (group.state === 'unconfigured') {
      return 'Требуется настройка';
    }
    return 'Moodle Solver';
  }

  private renderNonReady(group: Group, body: HTMLElement): void {
    const status = element('div', 'ms-status');
    if (group.state === 'queued' || group.state === 'requesting') {
      const spinner = element('span', 'ms-spinner');
      const text = element(
        'span',
        'ms-status-text',
        group.state === 'queued' ? 'В очереди на запрос…' : 'Запрашиваю ответ у модели…',
      );
      status.append(spinner, text);
      body.append(status);
      return;
    }

    const text = element(
      'p',
      'ms-status-text',
      group.error ||
        (group.state === 'canceled'
          ? 'Запрос отменён.'
          : 'Не удалось получить ответ. Проверьте настройки и повторите.'),
    );
    body.append(text);

    const footer = element('div', 'ms-footer');
    const retry = element('button', 'ms-action primary', 'Повторить');
    retry.type = 'button';
    retry.dataset.msAction = 'retry';
    footer.append(retry);

    if (group.state === 'unconfigured' || group.error?.toLowerCase().includes('настро')) {
      const settings = element('button', 'ms-action', 'Настройки');
      settings.type = 'button';
      settings.dataset.msAction = 'settings';
      footer.append(settings);
    }
    body.append(footer);
  }

  private renderReady(group: Group, body: HTMLElement): void {
    const result = group.result;
    if (!result) {
      return;
    }
    const answer = element('div', 'ms-answer');
    this.renderAnswer(answer, group.question, result);
    body.append(answer);

    const explanation = element('div', 'ms-explanation');
    explanation.append(element('div', 'ms-section-title', 'Почему это верно'));
    const paragraphs = result.explanation.split(/\n{2,}/).filter((part) => part.trim());
    for (const paragraph of paragraphs.length > 0 ? paragraphs : [result.explanation]) {
      const p = element('p');
      p.textContent = paragraph.trim();
      explanation.append(p);
    }
    body.append(explanation);

    if (result.incompleteContext || group.question.incompleteContext) {
      body.append(
        element(
          'div',
          'ms-warning',
          'Контекст неполный: часть изображений недоступна, ответ может быть неточным.',
        ),
      );
    }
  }

  private renderAnswer(
    container: HTMLElement,
    question: ExtractedQuestion,
    result: SolveResult,
  ): void {
    switch (result.answer.kind) {
      case 'multichoice-single': {
        this.renderOption(container, question, result.answer.optionId);
        break;
      }
      case 'multichoice-multi': {
        const list = element('ul', 'ms-answer-list');
        for (const optionId of result.answer.optionIds) {
          const item = element('li');
          this.renderOption(item, question, optionId);
          list.append(item);
        }
        container.append(list);
        break;
      }
      case 'truefalse': {
        container.append(
          element('div', 'ms-answer-main', result.answer.value ? 'Верно' : 'Неверно'),
        );
        break;
      }
      case 'shortanswer': {
        const [primary, ...rest] = result.answer.acceptedAnswers;
        container.append(element('div', 'ms-answer-main', primary ?? '—'));
        if (rest.length > 0) {
          container.append(
            element('div', 'ms-section-title', `Допустимые варианты: ${rest.join(', ')}`),
          );
        }
        break;
      }
      case 'numerical': {
        container.append(element('div', 'ms-answer-main', result.answer.value));
        break;
      }
      case 'matching': {
        const table = element('table', 'ms-pairs');
        for (const pair of result.answer.pairs) {
          const row = element('tr');
          row.append(
            element('td', undefined, stemText(question, pair.stemId)),
            element('td', 'ms-arrow', '→'),
            element('td', undefined, optionText(question, pair.optionId)),
          );
          table.append(row);
        }
        container.append(table);
        break;
      }
      case 'essay': {
        const plan = element('div', 'ms-essay-section');
        plan.append(element('div', 'ms-section-title', 'План'));
        const planList = element('ol');
        for (const point of result.answer.plan) {
          planList.append(element('li', undefined, point));
        }
        plan.append(planList);
        container.append(plan);

        const theses = element('div', 'ms-essay-section');
        theses.append(element('div', 'ms-section-title', 'Ключевые тезисы'));
        const thesisList = element('ul');
        for (const point of result.answer.theses) {
          thesisList.append(element('li', undefined, point));
        }
        theses.append(thesisList);
        container.append(theses);
        break;
      }
    }
  }

  private renderOption(container: HTMLElement, question: ExtractedQuestion, optionId: string): void {
    const line = element('div', 'ms-option');
    line.append(element('span', 'ms-option-text', optionText(question, optionId)));
    const images = optionImages(question, optionId);
    if (images.length > 0) {
      const thumbs = element('div', 'ms-thumbs');
      for (const image of images) {
        thumbs.append(this.createThumb(image));
      }
      line.append(thumbs);
    }
    container.append(line);
  }

  private createThumb(image: QuestionImageRef): HTMLImageElement {
    const img = document.createElement('img');
    img.className = 'ms-thumb';
    img.src = image.dataUrl ?? '';
    img.alt = image.alt ?? 'Изображение варианта';
    img.loading = 'lazy';
    return img;
  }
}
