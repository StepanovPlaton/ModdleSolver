import { STORAGE_KEY_API_KEY, STORAGE_KEY_SETTINGS } from '../shared/constants';
import type { SettingsSnapshotResponse, SolveBroadcast } from '../shared/messaging';
import { isSolveBroadcast } from '../shared/messaging';
import { isConfigured, type UiMode } from '../shared/settings';
import type { ExtractedQuestion, SolveResult } from '../shared/types';
import {
  acquireImages,
  createBrowserImageDeps,
  extractPageQuestionEntries,
  isActiveAttemptPage,
  watchQuestionBlocks,
  type AdapterContext,
  type NormalizedImageCache,
} from './extract';
import { extractQuestionWithControls } from './extract/adapters';
import {
  hasUserResponse,
  insertAnswer,
  supportsInsertion,
} from './insert';
import { SolverOverlay, type QuestionEntry, type SolveState } from './ui/overlay';

interface ControllerState {
  question: ExtractedQuestion;
  state: SolveState;
  result?: SolveResult;
  error?: string;
  requestId?: string;
  generation: number;
}

export class SolverController {
  private overlay: SolverOverlay | null = null;
  private readonly states = new Map<string, ControllerState>();
  private readonly imageCache: NormalizedImageCache = new Map();
  private readonly imageDeps = createBrowserImageDeps();
  private readonly blocks = new Map<string, HTMLElement>();
  private readonly autoApplied = new Set<string>();
  private stopWatcher: (() => void) | null = null;
  private settingsCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private configured = false;
  private autoInsert = false;
  private uiMode: UiMode = 'standard';
  private pageContext: AdapterContext | null = null;
  private started = false;

  async start(): Promise<void> {
    if (this.started || !isActiveAttemptPage(document, window.location)) {
      return;
    }
    this.started = true;

    this.overlay = new SolverOverlay({
      onReload: (key) => {
        void this.handleReload(key);
      },
      onRetry: (key) => {
        void this.handleReload(key);
      },
      onInsert: (key) => {
        this.handleInsert(key);
      },
      onOpenSettings: () => {
        void chrome.runtime.openOptionsPage();
      },
    });
    this.overlay.host.dataset.msConfigured = '0';

    await this.refreshSettings();
    this.refresh();

    this.stopWatcher = watchQuestionBlocks(document, {
      debounceMs: 250,
      onChange: () => this.refresh(),
    });
    chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
    chrome.storage.onChanged.addListener(this.onStorageChanged);
  }

  stop(): void {
    this.stopWatcher?.();
    this.stopWatcher = null;
    chrome.runtime.onMessage.removeListener(this.onRuntimeMessage);
    chrome.storage.onChanged.removeListener(this.onStorageChanged);
    if (this.settingsCheckTimer) {
      clearTimeout(this.settingsCheckTimer);
      this.settingsCheckTimer = null;
    }
    this.overlay?.destroy();
    this.overlay = null;
    this.states.clear();
    this.started = false;
  }

  private async refreshSettings(): Promise<void> {
    try {
      const snapshot = (await chrome.runtime.sendMessage({
        target: 'background',
        type: 'settings:snapshot',
      })) as SettingsSnapshotResponse | undefined;
      this.configured = snapshot ? isConfigured(snapshot.settings, snapshot.hasKey) : false;
      this.autoInsert = snapshot?.settings.autoInsert === true;
      this.uiMode = snapshot?.settings.uiMode ?? 'standard';
    } catch {
      this.configured = false;
    }
    if (this.overlay) {
      this.overlay.host.dataset.msConfigured = this.configured ? '1' : '0';
      this.overlay.setUiMode(this.uiMode);
    }
  }

  private refresh(): void {
    if (!this.overlay) {
      return;
    }
    const { entries, context } = extractPageQuestionEntries(document, window.location);
    this.pageContext = context;
    const newKeys: string[] = [];

    this.blocks.clear();
    for (const entry of entries) {
      this.blocks.set(entry.question.key, entry.block);
      const key = entry.question.key;
      if (!this.states.has(key)) {
        this.states.set(key, {
          question: entry.question,
          state: this.configured ? 'queued' : 'unconfigured',
          error: this.configured
            ? undefined
            : 'Требуется настройка API. Укажите базовый URL, ключ и модель в настройках расширения.',
          generation: 0,
        });
        newKeys.push(key);
      }
    }

    const overlayEntries: QuestionEntry[] = entries.map((entry) => {
      const state = this.states.get(entry.question.key);
      return { block: entry.block, question: state?.question ?? entry.question };
    });
    this.overlay.sync(overlayEntries);

    for (const entry of entries) {
      this.restoreState(entry.question.key);
    }

    if (this.autoInsert) {
      for (const entry of entries) {
        this.maybeAutoInsert(entry.question.key);
      }
    }

    for (const key of newKeys) {
      const state = this.states.get(key);
      if (!state) {
        continue;
      }
      if (this.configured) {
        void this.request(key, false);
      } else {
        this.overlay.setState(key, { state: 'unconfigured', error: state.error });
      }
    }
  }

  private restoreState(key: string): void {
    const state = this.states.get(key);
    if (!state || !this.overlay) {
      return;
    }
    if (state.state === 'ready' && state.result) {
      this.overlay.setState(key, { state: 'ready', result: state.result });
    } else if (state.state === 'error') {
      this.overlay.setState(key, { state: 'error', error: state.error });
    } else if (state.state === 'unconfigured') {
      this.overlay.setState(key, { state: 'unconfigured', error: state.error });
    } else {
      this.overlay.setState(key, { state: state.state });
    }
  }

  private async request(key: string, regenerate: boolean): Promise<void> {
    const state = this.states.get(key);
    if (!state || !this.overlay) {
      return;
    }

    const generation = state.generation + 1;
    state.generation = generation;

    if (state.requestId && (state.state === 'queued' || state.state === 'requesting')) {
      const previousId = state.requestId;
      state.requestId = undefined;
      void chrome.runtime
        .sendMessage({ target: 'background', type: 'solve:cancel', requestId: previousId })
        .catch(() => undefined);
    }

    state.state = 'requesting';
    state.error = undefined;
    this.overlay.setState(key, { state: 'requesting' });

    try {
      await acquireImages(state.question, this.imageDeps, this.imageCache);
    } catch {
      // acquireImages handles individual failures.
    }
    if (!this.overlay || state.generation !== generation) {
      return;
    }
    this.overlay.setQuestion(key, state.question);

    state.state = 'queued';
    this.overlay.setState(key, { state: 'queued' });

    const requestId = crypto.randomUUID();
    state.requestId = requestId;
    try {
      const reply = (await chrome.runtime.sendMessage({
        target: 'background',
        type: 'solve',
        requestId,
        question: state.question,
        regenerate,
      })) as { status?: string; error?: string } | undefined;

      if (state.generation !== generation) {
        return;
      }
      if (reply?.error) {
        state.state = 'error';
        state.error = reply.error;
        this.overlay?.setState(key, { state: 'error', error: reply.error });
      }
    } catch {
      if (state.generation !== generation) {
        return;
      }
      state.state = 'error';
      state.error = 'Не удалось связаться с расширением. Перезагрузите страницу и повторите.';
      this.overlay.setState(key, { state: 'error', error: state.error });
    }
  }

  private async handleReload(key: string): Promise<void> {
    const state = this.states.get(key);
    if (!state) {
      return;
    }
    if (!this.configured) {
      await this.refreshSettings();
      if (!this.configured) {
        state.state = 'unconfigured';
        state.error =
          'Требуется настройка API. Укажите базовый URL, ключ и модель в настройках расширения.';
        this.overlay?.setState(key, { state: 'unconfigured', error: state.error });
        return;
      }
    }
    await this.request(key, true);
  }

  private handleInsert(key: string): void {
    const state = this.states.get(key);
    const block = this.blocks.get(key);
    if (!state?.result || !block || !this.pageContext) {
      return;
    }
    this.autoApplied.add(`${key}|${state.result.createdAt}`);
    const outcome = insertAnswer(block, this.pageContext, key, state.result.answer);
    this.overlay?.showNotice(
      key,
      outcome.ok ? 'Ответ подставлен' : outcome.reason ?? 'Не удалось подставить ответ',
      outcome.ok,
    );
  }

  private maybeAutoInsert(key: string): void {
    const state = this.states.get(key);
    const block = this.blocks.get(key);
    if (!state?.result || !block || !this.pageContext || !this.autoInsert) {
      return;
    }
    const stamp = `${key}|${state.result.createdAt}`;
    if (this.autoApplied.has(stamp) || !supportsInsertion(state.result.kind)) {
      return;
    }
    const { question, controls } = extractQuestionWithControls(block, this.pageContext);
    if (question.key !== key) {
      return;
    }
    this.autoApplied.add(stamp);
    if (hasUserResponse(controls)) {
      return;
    }
    const outcome = insertAnswer(block, this.pageContext, key, state.result.answer);
    if (!outcome.ok) {
      this.overlay?.showNotice(key, outcome.reason ?? 'Автоподстановка не удалась', false);
    }
  }

  private onRuntimeMessage = (message: unknown): void => {
    if (!isSolveBroadcast(message) || !this.overlay) {
      return;
    }
    const update: SolveBroadcast = message;
    const state = this.states.get(update.questionKey);
    if (!state || !state.requestId || update.requestId !== state.requestId) {
      return;
    }

    switch (update.state) {
      case 'queued':
      case 'requesting':
        state.state = update.state;
        this.overlay.setState(update.questionKey, { state: update.state });
        break;
      case 'done':
        if (update.result) {
          state.state = 'ready';
          state.result = update.result;
          state.error = undefined;
          this.overlay.setState(update.questionKey, { state: 'ready', result: update.result });
          this.maybeAutoInsert(update.questionKey);
        }
        break;
      case 'error':
        state.state = 'error';
        state.error = update.error ?? 'Не удалось получить ответ.';
        this.overlay.setState(update.questionKey, { state: 'error', error: state.error });
        break;
      case 'canceled':
        state.state = 'canceled';
        this.overlay.setState(update.questionKey, { state: 'canceled' });
        break;
    }
  };

  private onStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local') {
      return;
    }
    if (!(STORAGE_KEY_SETTINGS in changes) && !(STORAGE_KEY_API_KEY in changes)) {
      return;
    }
    if (this.settingsCheckTimer) {
      clearTimeout(this.settingsCheckTimer);
    }
    this.settingsCheckTimer = setTimeout(() => {
      this.settingsCheckTimer = null;
      void this.onSettingsMaybeChanged();
    }, 300);
  };

  private async onSettingsMaybeChanged(): Promise<void> {
    const wasConfigured = this.configured;
    await this.refreshSettings();
    if (!this.overlay) {
      return;
    }
    if (this.configured && !wasConfigured) {
      for (const [key, state] of this.states) {
        if (state.state === 'unconfigured') {
          void this.request(key, false);
        }
      }
    }
    if (this.autoInsert) {
      for (const [key, state] of this.states) {
        if (state.state === 'ready') {
          this.maybeAutoInsert(key);
        }
      }
    }
  }
}
