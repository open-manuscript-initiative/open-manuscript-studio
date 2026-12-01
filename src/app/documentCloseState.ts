const DOCUMENT_CLOSED_STORAGE_KEY = 'omi:document-closed';

export function getDocumentClosedToken(): string | null {
  try {
    const value = window.localStorage.getItem(DOCUMENT_CLOSED_STORAGE_KEY);
    return value === '1' || value?.startsWith('1:') ? value : null;
  } catch { return null; }
}

export function isDocumentClosedState(): boolean {
  return getDocumentClosedToken() !== null;
}

export function markDocumentClosedState(): void {
  try {
    window.localStorage.setItem(DOCUMENT_CLOSED_STORAGE_KEY, '1:' + crypto.randomUUID());
  } catch {
    // Closing the current in-memory document should still work if storage is unavailable.
  }
}

export function clearDocumentClosedState(): void {
  try {
    window.localStorage.removeItem(DOCUMENT_CLOSED_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage and continue with the current runtime session.
  }
}