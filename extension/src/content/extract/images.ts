import { MAX_IMAGES_PER_QUESTION } from '../../shared/constants';
import type { ImageRole, QuestionImageRef } from '../../shared/types';

const MATH_SELECTOR = 'mjx-container, math, .MathJax, .MathJax_Display';
const DECORATIVE_ANCESTORS = [
  '.questionflag',
  '.userpicture',
  '.usermenu',
  '.drawer',
  '.modal',
  '.message-app',
  'nav',
  'header',
  'footer',
  '.navbar',
].join(',');
const DECORATIVE_CLASS_RE = /(^|\s)(icon|iconlarge|smallicon|questionflagimage|userpicture|badge|emoji|emoticon)(\s|$)/i;

export interface RawImageContainer {
  element: Element;
  role: ImageRole;
  ownerId?: string;
}

export interface ImageCandidate {
  containerIndex: number;
  element: Element | null;
  url: string;
  role: ImageRole;
  ownerId?: string;
  alt: string;
  markInText: boolean;
  mime: string;
  fileName?: string;
}

export interface CollectedImages {
  candidates: ImageCandidate[];
  byElement: Map<Element, ImageCandidate>;
}

function resolveUrl(raw: string, base: string): string {
  try {
    return new URL(raw, base).href;
  } catch {
    return '';
  }
}

function pickFromSrcset(srcset: string): string {
  let bestUrl = '';
  let bestScore = -1;
  for (const entry of srcset.split(',')) {
    const parts = entry.trim().split(/\s+/);
    const url = parts[0];
    if (!url) {
      continue;
    }
    const descriptor = parts[1] ?? '';
    const match = descriptor.match(/^([\d.]+)([wx])$/);
    const score = match ? Number.parseFloat(match[1] ?? '0') * (match[2] === 'x' ? 1_000 : 1) : 0;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function pickImageUrl(image: HTMLImageElement, base: string): string {
  const current = image.currentSrc?.trim();
  if (current) {
    return resolveUrl(current, base);
  }
  const srcset = image.getAttribute('srcset');
  if (srcset) {
    const best = pickFromSrcset(srcset);
    if (best) {
      return resolveUrl(best, base);
    }
  }
  const src = image.getAttribute('src')?.trim();
  return src ? resolveUrl(src, base) : '';
}

function decorativeUrl(url: string): boolean {
  return (
    /\/theme\/image\.php\//i.test(url) ||
    /\/pix\//i.test(url) ||
    /\/user\/icon\//i.test(url) ||
    /\/user\/picture/i.test(url)
  );
}

function isDecorativeImage(image: Element, url: string): boolean {
  if (decorativeUrl(url) || DECORATIVE_CLASS_RE.test(image.getAttribute('class') ?? '')) {
    return true;
  }
  if (image.closest(DECORATIVE_ANCESTORS) || image.closest(MATH_SELECTOR)) {
    return true;
  }
  if (image.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  const width = Number.parseInt(image.getAttribute('width') ?? '', 10);
  const height = Number.parseInt(image.getAttribute('height') ?? '', 10);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= 24 && height <= 24) {
    return true;
  }
  return false;
}

function serializeInlineSvg(svg: Element): string {
  let markup = '';
  if (typeof XMLSerializer !== 'undefined') {
    try {
      markup = new XMLSerializer().serializeToString(svg);
    } catch {
      markup = '';
    }
  }
  if (!markup) {
    markup = svg.outerHTML;
  }
  if (!/\sxmlns=/.test(markup)) {
    markup = markup.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return markup;
}

function backgroundUrls(element: Element, view: Window | null): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const collect = (value: string | null | undefined) => {
    if (!value) {
      return;
    }
    for (const match of value.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
      const url = match[2]?.trim();
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }
  };
  const style = (element as HTMLElement).style;
  collect(style?.backgroundImage);
  if (view) {
    try {
      const computed = view.getComputedStyle(element).backgroundImage;
      if (computed && computed !== style?.backgroundImage) {
        collect(computed);
      }
    } catch {
      // jsdom or unusual element: ignore computed styles.
    }
  }
  return urls;
}

function mimeFromUrl(url: string): string {
  if (url.startsWith('data:')) {
    const header = url.slice(5).split(',')[0]?.split(';')[0]?.trim().toLowerCase();
    if (header?.startsWith('image/')) {
      return header;
    }
  }
  const path = url.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  if (path.endsWith('.gif')) return 'image/gif';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.bmp')) return 'image/bmp';
  return 'image/png';
}

function fileNameFromUrl(url: string): string | undefined {
  if (url.startsWith('data:')) {
    return undefined;
  }
  try {
    const path = new URL(url).pathname;
    const name = decodeURIComponent(path.split('/').filter(Boolean).pop() ?? '');
    return name || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Collects images from question text, answer options and matching stems.
 * Decorative theme images, icons, avatars and MathJax glyphs are ignored.
 */
export function collectImages(
  containers: RawImageContainer[],
  doc: Document,
): CollectedImages {
  const base = doc.baseURI;
  const view = doc.defaultView;
  const candidates: ImageCandidate[] = [];
  const byElement = new Map<Element, ImageCandidate>();

  containers.forEach((container, containerIndex) => {
    const seen = new Set<string>();
    const nodes: Element[] = [container.element, ...Array.from(container.element.querySelectorAll('*'))];

    for (const element of nodes) {
      if (element !== container.element && element.closest('.questionflag, .sr-only, .accesshide, .im-feedback, .outcome, .comment')) {
        continue;
      }

      if (element.tagName === 'IMG') {
        const url = pickImageUrl(element as HTMLImageElement, base);
        if (!url || seen.has(url) || isDecorativeImage(element, url)) {
          continue;
        }
        seen.add(url);
        const candidate: ImageCandidate = {
          containerIndex,
          element,
          url,
          role: container.role,
          ownerId: container.ownerId,
          alt: element.getAttribute('alt')?.trim() ?? '',
          markInText: true,
          mime: mimeFromUrl(url),
          fileName: fileNameFromUrl(url),
        };
        candidates.push(candidate);
        byElement.set(element, candidate);
        continue;
      }

      if (element.tagName === 'SVG') {
        if (
          element.closest(MATH_SELECTOR) ||
          element.closest(DECORATIVE_ANCESTORS) ||
          DECORATIVE_CLASS_RE.test(element.getAttribute('class') ?? '')
        ) {
          continue;
        }
        const markup = serializeInlineSvg(element);
        if (!markup) {
          continue;
        }
        const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        if (seen.has(url)) {
          continue;
        }
        seen.add(url);
        const candidate: ImageCandidate = {
          containerIndex,
          element,
          url,
          role: container.role,
          ownerId: container.ownerId,
          alt: element.getAttribute('aria-label') ?? '',
          markInText: true,
          mime: 'image/svg+xml',
        };
        candidates.push(candidate);
        byElement.set(element, candidate);
        continue;
      }

      for (const rawUrl of backgroundUrls(element, view)) {
        const url = resolveUrl(rawUrl, base);
        if (!url || seen.has(url) || decorativeUrl(url) || element.closest(MATH_SELECTOR)) {
          continue;
        }
        seen.add(url);
        candidates.push({
          containerIndex,
          element: null,
          url,
          role: container.role,
          ownerId: container.ownerId,
          alt: '',
          markInText: false,
          mime: mimeFromUrl(url),
          fileName: fileNameFromUrl(url),
        });
      }
    }
  });

  return { candidates, byElement };
}

export interface SelectedImages {
  refs: QuestionImageRef[];
  omitted: number;
}

export function selectImageRefs(candidates: ImageCandidate[]): SelectedImages {
  const selected = candidates.slice(0, MAX_IMAGES_PER_QUESTION);
  const refs = selected.map<QuestionImageRef>((candidate, index) => ({
    id: `img-${index + 1}`,
    role: candidate.role,
    ownerId: candidate.ownerId,
    fileName: candidate.fileName,
    sourceUrl: candidate.url,
    alt: candidate.alt || undefined,
    mime: candidate.mime,
    status: 'pending',
  }));
  return { refs, omitted: Math.max(0, candidates.length - selected.length) };
}

export function markerMap(
  candidates: ImageCandidate[],
  refs: QuestionImageRef[],
): Map<Element, string> {
  const markers = new Map<Element, string>();
  candidates.slice(0, refs.length).forEach((candidate, index) => {
    const ref = refs[index];
    if (candidate.element && candidate.markInText && ref) {
      markers.set(candidate.element, ref.id);
    }
  });
  return markers;
}

export function candidateIdentities(
  candidates: ImageCandidate[],
  containerIndex: number,
): string[] {
  return candidates
    .filter((candidate) => candidate.containerIndex === containerIndex)
    .map((candidate) => candidate.url)
    .sort();
}

export interface NormalizedImageData {
  dataUrl: string;
  mime: string;
  width: number;
  height: number;
}

export interface ImageAcquisitionDeps {
  isAllowedSource: (url: string) => boolean;
  fetchImage: (url: string) => Promise<Blob>;
  normalize: (blob: Blob, mimeHint: string) => Promise<NormalizedImageData>;
}

export interface AcquisitionOutcome {
  failed: number;
  incomplete: boolean;
  warnings: string[];
}

/**
 * Downloads and normalizes images. All images sharing the same source URL use a
 * single download and decode result.
 */
export type NormalizedImageCache = Map<string, NormalizedImageData | 'failed'>;

export async function acquireImages(
  question: { images: QuestionImageRef[]; incompleteContext: boolean; warnings: string[] },
  deps: ImageAcquisitionDeps,
  cache?: NormalizedImageCache,
): Promise<AcquisitionOutcome> {
  const pending = new Map<string, Promise<NormalizedImageData>>();
  let failed = 0;

  const apply = (image: QuestionImageRef, normalized: NormalizedImageData) => {
    image.dataUrl = normalized.dataUrl;
    image.mime = normalized.mime;
    image.width = normalized.width;
    image.height = normalized.height;
    image.status = 'ok';
  };

  for (const image of question.images) {
    if (image.status !== 'pending') {
      continue;
    }
    const source = image.sourceUrl;
    if (!source) {
      image.status = 'failed';
      image.reason = 'missing-source';
      failed += 1;
      continue;
    }
    if (!deps.isAllowedSource(source)) {
      image.status = 'failed';
      image.reason = 'external';
      failed += 1;
      continue;
    }

    const cached = cache?.get(source);
    if (cached === 'failed') {
      image.status = 'failed';
      image.reason = 'unavailable';
      failed += 1;
      continue;
    }
    if (cached) {
      apply(image, cached);
      continue;
    }

    try {
      let task = pending.get(source);
      if (!task) {
        task = deps.fetchImage(source).then((blob) => deps.normalize(blob, image.mime));
        pending.set(source, task);
      }
      const normalized = await task;
      cache?.set(source, normalized);
      apply(image, normalized);
    } catch {
      cache?.set(source, 'failed');
      image.status = 'failed';
      image.reason = 'unavailable';
      failed += 1;
    }
  }

  const warnings: string[] = [];
  if (failed > 0) {
    question.incompleteContext = true;
    warnings.push(`Не удалось загрузить изображений: ${failed}.`);
    question.warnings.push(warnings[0] as string);
  }
  return { failed, incomplete: failed > 0, warnings };
}
