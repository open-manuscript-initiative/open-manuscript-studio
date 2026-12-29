let closedKey = 'omi:document-closed';

export function setDocumentClosedKey(key: string): void {
  closedKey = key;
}

export function getDocumentClosedToken(): string | null {
  try {
    const value = window.localStorage.getItem(closedKey);
    return value === '1' || value?.startsWith('1:') ? value : null;
  } catch { return null; }
}

export function isDocumentClosedState(): boolean {
  return getDocumentClosedToken() !== null;
}

export function markDocumentClosedState(): void {
  try {
    window.localStorage.setItem(closedKey, '1:' + crypto.randomUUID());
  } catch {
    // Closing the current in-memory document should still work if storage is unavailable.
  }
}

export function clearDocumentClosedState(): void {
  try {
    window.localStorage.removeItem(closedKey);
  } catch {
    // Ignore unavailable storage and continue with the current runtime session.
  }
}