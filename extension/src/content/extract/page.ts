export type QuestionPageKind = 'attempt' | 'summary' | 'review' | 'other';

const EXCLUDED_ANCESTORS = [
  '.modal',
  '.drawer',
  '#mod_quiz_preflight_form',
  '.question-preview',
  '.que-preview',
  '#moodle-solver-root',
  '[data-moodle-solver]',
].join(',');

const EXTENSION_MARKERS = '#moodle-solver-root, [data-moodle-solver]';

export interface PageContext {
  site: string;
  attemptId: string;
  pageIndex: number;
}

export function detectPageKind(doc: Document, location: Location): QuestionPageKind {
  const bodyId = doc.body?.id ?? '';
  if (bodyId === 'page-mod-quiz-attempt') {
    return 'attempt';
  }
  if (bodyId === 'page-mod-quiz-summary') {
    return 'summary';
  }
  if (bodyId === 'page-mod-quiz-review') {
    return 'review';
  }

  const path = location.pathname;
  if (path.endsWith('/mod/quiz/attempt.php')) {
    return 'attempt';
  }
  if (path.endsWith('/mod/quiz/summary.php')) {
    return 'summary';
  }
  if (path.endsWith('/mod/quiz/review.php')) {
    return 'review';
  }
  return 'other';
}

export function isActiveAttemptPage(doc: Document, location: Location): boolean {
  return detectPageKind(doc, location) === 'attempt' && Boolean(doc.getElementById('responseform'));
}

export function findQuestionBlocks(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>('.que')).filter(
    (element) => !element.closest(EXCLUDED_ANCESTORS),
  );
}

export function readPageContext(doc: Document, location: Location): PageContext {
  const params = new URL(location.href).searchParams;
  const attemptInput = doc.querySelector<HTMLInputElement>('input[name="attempt"]');
  const pageInput = doc.querySelector<HTMLInputElement>('input[name="thispage"]');
  const attemptId = attemptInput?.value?.trim() || params.get('attempt') || '';
  const rawPage = pageInput?.value ?? params.get('page') ?? '0';
  const pageIndex = Number.parseInt(rawPage, 10);
  return {
    site: location.origin,
    attemptId,
    pageIndex: Number.isFinite(pageIndex) ? pageIndex : 0,
  };
}

function blockSignature(blocks: HTMLElement[]): string {
  return blocks
    .map((block) => {
      const text = block.querySelector('.qtext')?.textContent?.length ?? 0;
      const controls = block.querySelectorAll('.answer input, .answer select, textarea').length;
      return `${block.id || 'no-id'}:${text}:${controls}`;
    })
    .join('|');
}

function isExtensionNode(node: Node): boolean {
  if (node instanceof Element) {
    return Boolean(node.closest(EXTENSION_MARKERS));
  }
  const parent = node.parentElement;
  return parent ? Boolean(parent.closest(EXTENSION_MARKERS)) : false;
}

function isExtensionMutation(mutation: MutationRecord): boolean {
  const nodes: Node[] = [mutation.target, ...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)];
  return nodes.length > 0 && nodes.every(isExtensionNode);
}

export interface QuestionWatcherOptions {
  debounceMs?: number;
  onChange: (blocks: HTMLElement[]) => void;
}

/**
 * Watches the document for question blocks, debounces bursts of mutations and
 * only notifies when the set (or shape) of questions changes.
 */
export function watchQuestionBlocks(doc: Document, options: QuestionWatcherOptions): () => void {
  const debounceMs = options.debounceMs ?? 200;
  let lastSignature = blockSignature(findQuestionBlocks(doc));
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = () => {
    const blocks = findQuestionBlocks(doc);
    const signature = blockSignature(blocks);
    if (signature !== lastSignature) {
      lastSignature = signature;
      options.onChange(blocks);
    }
  };

  const observer = new MutationObserver((mutations) => {
    if (mutations.every(isExtensionMutation)) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(check, debounceMs);
  });

  if (doc.body) {
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  return () => {
    observer.disconnect();
    if (timer !== null) {
      clearTimeout(timer);
    }
  };
}
