import { SESSION_CACHE_PREFIX } from '../shared/constants';
import type { SolveResult } from '../shared/types';

const MAX_CACHE_ENTRIES = 80;

function storageKey(questionKey: string): string {
  return `${SESSION_CACHE_PREFIX}${questionKey}`;
}

function isSolveResult(value: unknown): value is SolveResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { explanation?: unknown }).explanation === 'string' &&
    typeof (value as { kind?: unknown }).kind === 'string'
  );
}

export async function getCachedResult(questionKey: string): Promise<SolveResult | null> {
  const key = storageKey(questionKey);
  const stored = await chrome.storage.session.get(key);
  const value = stored[key];
  return isSolveResult(value) ? value : null;
}

export async function setCachedResult(questionKey: string, result: SolveResult): Promise<void> {
  await chrome.storage.session.set({ [storageKey(questionKey)]: result });

  const all = await chrome.storage.session.get(null);
  const entries = Object.entries(all).filter(([key]) => key.startsWith(SESSION_CACHE_PREFIX));
  if (entries.length <= MAX_CACHE_ENTRIES) {
    return;
  }
  entries.sort((a, b) => {
    const left = (a[1] as { createdAt?: number }).createdAt ?? 0;
    const right = (b[1] as { createdAt?: number }).createdAt ?? 0;
    return left - right;
  });
  const removeKeys = entries
    .slice(0, entries.length - MAX_CACHE_ENTRIES)
    .map(([key]) => key);
  if (removeKeys.length > 0) {
    await chrome.storage.session.remove(removeKeys);
  }
}

export async function clearCachedResult(questionKey: string): Promise<void> {
  await chrome.storage.session.remove(storageKey(questionKey));
}
