import { CONTENT_SCRIPT_ID_PREFIX } from '../shared/constants';
import { hasOriginPermission } from '../shared/permissions';

function scriptId(origin: string): string {
  let hash = 2166136261;
  for (let index = 0; index < origin.length; index += 1) {
    hash ^= origin.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${CONTENT_SCRIPT_ID_PREFIX}${(hash >>> 0).toString(36)}`;
}

export async function syncContentScripts(sites: string[]): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const ourIds = existing
    .filter((script) => script.id.startsWith(CONTENT_SCRIPT_ID_PREFIX))
    .map((script) => script.id);
  if (ourIds.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: ourIds });
  }

  const permitted: string[] = [];
  for (const site of sites) {
    if (await hasOriginPermission(site)) {
      permitted.push(site);
    }
  }
  if (permitted.length === 0) {
    return;
  }

  await chrome.scripting.registerContentScripts(
    permitted.map((origin) => ({
      id: scriptId(origin),
      matches: [`${origin}/*`],
      js: ['content.js'],
      runAt: 'document_idle',
      allFrames: false,
      persistAcrossSessions: true,
    })),
  );
}
