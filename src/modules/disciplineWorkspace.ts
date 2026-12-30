import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

export function getDisciplineWorkspaceStorageKey(userId: string, workspaceId: string, moduleId: string): string {
  return `omi:discipline-workspace:v1:${encodeURIComponent(userId)}:${encodeURIComponent(workspaceId)}:${encodeURIComponent(moduleId)}`;
}

export function newWorkspaceId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type WorkspaceIssue = 'invalid' | 'unsupported' | 'unavailable' | 'unsaved';

interface LocalWorkspace<T> {
  key: string;
  raw: string | null;
  value: T;
  issue?: WorkspaceIssue;
  dirty?: boolean;
}

export interface WorkspaceRecoveryState {
  issue: WorkspaceIssue;
  original: string | null;
  draft?: string;
  retry: () => void;
  reset: () => void;
}

export function hasStringFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && fields.every(field => typeof (value as Record<string, unknown>)[field] === 'string');
}

function readLocalWorkspace<T>(key: string, createDefault: () => T, validate: (value: unknown) => value is T): LocalWorkspace<T> {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return { key, raw: null, value: createDefault(), issue: 'unavailable' };
  }
  if (raw === null) return { key, raw, value: createDefault() };
  try {
    const value: unknown = JSON.parse(raw);
    // Some v1 panels have no version field. Check explicit versions before
    // accepting a future record that still has all of today's required fields.
    if (value && typeof value === 'object' && (
      ('schemaVersion' in value && value.schemaVersion !== 1) || ('version' in value && value.version !== 1)
    )) return { key, raw, value: createDefault(), issue: 'unsupported' };
    if (validate(value)) return { key, raw, value };
  } catch { /* Preserve even truncated JSON exactly as stored. */ }
  return { key, raw, value: createDefault(), issue: 'invalid' };
}

export function useLocalWorkspace<T>(
  key: string, createDefault: () => T, validate: (value: unknown) => value is T,
): [T, Dispatch<SetStateAction<T>>, WorkspaceRecoveryState | null] {
  const read = () => readLocalWorkspace(key, createDefault, validate);
  const [state, setState] = useState(read);
  // A mounted panel may be reused across workspaces. Never persist its previous
  // value under a new key, even if an asynchronous import completes late.
  if (state.key !== key) setState(read());

  const update: Dispatch<SetStateAction<T>> = action => setState(current => {
    if (current.key !== key || current.issue) return current;
    const value = typeof action === 'function' ? (action as (previous: T) => T)(current.value) : action;
    return { ...current, value, dirty: true };
  });

  useEffect(() => {
    if (!state.dirty || state.issue || state.key !== key) return;
    try {
      const storage = window.localStorage;
      if (storage.getItem(key) !== state.raw) throw new Error('WORKSPACE_CHANGED');
      const raw = JSON.stringify(state.value);
      storage.setItem(key, raw);
      setState(current => current.key === key && current.raw === state.raw
        ? { ...current, raw, dirty: current !== state } : current);
    } catch {
      // Preserve the draft for export on quota errors and cross-window changes.
      setState(current => current.key === key && current.dirty
        ? { ...current, issue: 'unsaved' } : current);
    }
  }, [key, state]);

  if (!state.issue) return [state.value, update, null];
  const retry = () => {
    if (state.issue === 'unsaved') setState({ ...state, issue: undefined });
    else setState(read());
  };
  const reset = () => {
    if (state.raw === null || (state.issue !== 'invalid' && state.issue !== 'unsupported')) return;
    try {
      // Confirmation covers only the record that the user was offered.
      if (window.localStorage.getItem(key) === state.raw) window.localStorage.removeItem(key);
      retry();
    } catch {
      setState({ ...state, issue: 'unavailable' });
    }
  };
  return [state.value, update, {
    issue: state.issue, original: state.raw, retry, reset,
    draft: state.issue === 'unsaved' ? JSON.stringify(state.value) : undefined,
  }];
}

export function downloadWorkspaceFile(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadWorkspaceJson(name: string, value: unknown): void {
  downloadWorkspaceFile(name, JSON.stringify(value, null, 2), 'application/json;charset=utf-8');
}

export function safeWorkspaceFileName(value: string, fallback: string): string {
  return (value || fallback).normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || fallback;
}

export function readTiptapText(content: string): string {
  try {
    const visit = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const value = node as { type?: unknown; text?: unknown; content?: unknown };
      if (value.type === 'text' && typeof value.text === 'string') return value.text;
      if (value.type === 'hardBreak') return '\n';
      const children = Array.isArray(value.content) ? value.content.map(visit).join('') : '';
      return ['paragraph', 'heading', 'blockquote', 'listItem'].includes(String(value.type)) ? children + '\n' : children;
    };
    return visit(JSON.parse(content)).trim();
  } catch {
    return content.trim();
  }
}

export function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
