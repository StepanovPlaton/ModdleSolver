const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const ENDPOINT_SUFFIX_RE = /\/(?:chat\/completions|completions|models)$/i;

function withScheme(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Укажите URL.');
  }
  return SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function parseHttpUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(withScheme(input));
  } catch {
    throw new Error('Некорректный URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Поддерживаются только HTTP и HTTPS.');
  }
  return url;
}

/**
 * Normalizes an OpenAI-compatible API base URL:
 * - adds https:// when the scheme is missing;
 * - strips a pasted /chat/completions or /models suffix;
 * - removes trailing slashes, query and hash.
 */
export function normalizeApiBaseUrl(input: string): string {
  const url = parseHttpUrl(input);
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(ENDPOINT_SUFFIX_RE, '');
  path = path.replace(/\/+$/, '');
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

/** Normalizes a Moodle site URL to its origin (scheme + host + port). */
export function normalizeMoodleSite(input: string): string {
  return parseHttpUrl(input).origin;
}

export function originOfUrl(input: string): string {
  return parseHttpUrl(input).origin;
}

export function joinApiPath(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export function isHttpUrl(input: string): boolean {
  try {
    parseHttpUrl(input);
    return true;
  } catch {
    return false;
  }
}
