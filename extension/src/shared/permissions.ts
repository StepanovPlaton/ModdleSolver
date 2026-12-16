export function originPattern(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/*`;
}

export async function hasOriginPermission(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [originPattern(origin)] });
  } catch {
    return false;
  }
}

/** Must be called from a user gesture (for example a click on the options page). */
export async function requestOriginPermission(origin: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [originPattern(origin)] });
}

export async function removeOriginPermission(origin: string): Promise<void> {
  try {
    await chrome.permissions.remove({ origins: [originPattern(origin)] });
  } catch {
    // Ignore: permission may already be gone.
  }
}
