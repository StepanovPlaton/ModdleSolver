import { extractQuestion, type AdapterContext } from './adapters';
import { detectPageKind, findQuestionBlocks, readPageContext } from './page';
import type { ExtractedQuestion } from '../../shared/types';

export * from './page';
export * from './adapters';
export * from './images';
export * from './browser-images';
export * from './key';
export * from './dom-text';

export interface PageExtraction {
  pageKind: ReturnType<typeof detectPageKind>;
  context: AdapterContext;
  questions: ExtractedQuestion[];
}

export interface PageQuestionEntry {
  block: HTMLElement;
  question: ExtractedQuestion;
}

export interface PageEntryExtraction extends PageExtraction {
  entries: PageQuestionEntry[];
}

/**
 * Extracts all questions together with their DOM blocks for UI positioning.
 * Only active attempts are processed.
 */
export function extractPageQuestionEntries(
  doc: Document,
  location: Location,
): PageEntryExtraction {
  const pageKind = detectPageKind(doc, location);
  const context = readPageContext(doc, location);
  if (pageKind !== 'attempt') {
    return { pageKind, context, questions: [], entries: [] };
  }

  const entries = findQuestionBlocks(doc).map((block) => ({
    block,
    question: extractQuestion(block, context),
  }));
  return {
    pageKind,
    context,
    entries,
    questions: entries.map((entry) => entry.question),
  };
}

/**
 * Extracts all questions from the current page, but only for active attempts.
 * Summary, review, course pages and modals produce an empty result.
 */
export function extractQuestionsFromPage(doc: Document, location: Location): PageExtraction {
  const { pageKind, context, questions } = extractPageQuestionEntries(doc, location);
  return { pageKind, context, questions };
}
