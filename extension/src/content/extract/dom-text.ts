const DEFAULT_SKIP_SELECTOR = [
  '.accesshide',
  '.sr-only',
  '[hidden]',
  '.answernumber',
  '.im-controls',
  '.im-feedback',
  '.outcome',
  '.comment',
  '.specificfeedback',
  '.generalfeedback',
  '.rightanswer',
  '.feedback',
  '.state',
  '.grade',
  '.questionflag',
  '.editquestion',
  '.submitbtns',
  '.mod_quiz-prev-nav',
  '.mod_quiz-next-nav',
  '.attachments',
  '.prompt',
  '.qtype_essay_editor',
  'style',
  'noscript',
  'script:not([type^="math/tex"])',
].join(',');

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET',
  'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE',
  'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);

const MATH_SELECTOR = 'mjx-container, math, .MathJax, .MathJax_Display';

function extractTex(element: Element): string | null {
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]');
  if (annotation?.textContent?.trim()) {
    return annotation.textContent.trim();
  }
  const dataLatex = element.getAttribute('data-latex');
  if (dataLatex?.trim()) {
    return dataLatex.trim();
  }
  const script = element.querySelector('script[type^="math/tex"]');
  if (script?.textContent?.trim()) {
    return script.textContent.trim();
  }
  if (element.matches('math')) {
    const fallback = element.textContent?.trim();
    return fallback || null;
  }
  return null;
}

function wrapTex(tex: string, display: boolean): string {
  if (/^\\\(|^\\\[|^\$/.test(tex)) {
    return tex;
  }
  return display ? `\\[${tex}\\]` : `\\(${tex}\\)`;
}

function isSkipped(element: Element): boolean {
  try {
    return element.matches(DEFAULT_SKIP_SELECTOR);
  } catch {
    return false;
  }
}

function textOfChildren(element: Element, context: TextContext): string {
  let result = '';
  for (const child of Array.from(element.childNodes)) {
    result += walk(child, context);
  }
  return result;
}

function walk(node: Node, context: TextContext): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node as Text).data ?? '';
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const element = node as Element;

  if (element.matches('script[type^="math/tex"]')) {
    const display = element.getAttribute('type')?.includes('mode=display') ?? false;
    return ` ${wrapTex(element.textContent?.trim() ?? '', display)} `;
  }

  if (element.matches(MATH_SELECTOR)) {
    const tex = extractTex(element);
    if (tex) {
      const display = element.tagName === 'MATH'
        ? element.getAttribute('display') === 'block'
        : Boolean(element.querySelector('annotation[display="block"]'));
      return ` ${wrapTex(tex, display)} `;
    }
    return ` ${normalizeExtractedText(element.textContent ?? '')} `;
  }

  if (isSkipped(element)) {
    return '';
  }

  if (element.tagName === 'IMG' || element.tagName === 'SVG') {
    const marker = context.markerFor?.(element);
    return marker ? ` [${marker}] ` : '';
  }

  if (element.tagName === 'BR') {
    return '\n';
  }

  const children = textOfChildren(element, context);
  if (BLOCK_TAGS.has(element.tagName)) {
    return `\n${children}\n`;
  }
  return children;
}

export interface TextExtractionOptions {
  markerFor?: (element: Element) => string | undefined;
}

interface TextContext {
  markerFor?: (element: Element) => string | undefined;
}

export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Converts a question DOM fragment to normalized plain text.
 *
 * Images and inline SVG are replaced with markers returned by `markerFor`.
 * MathJax 2/3 markup is converted back to TeX delimiters when possible.
 */
export function extractText(element: Element, options: TextExtractionOptions = {}): string {
  const raw = walk(element, { markerFor: options.markerFor });
  return normalizeExtractedText(raw);
}
