import type { ProjectFile } from './project';

export type ActionRequest = {
  files: ProjectFile[]; from: number; to: number;
  action: 'quick' | 'suggest' | 'variable' | 'function' | 'move' | 'parameters' | 'unused' | 'imports';
  name?: string; target?: number; includeAlternatives?: boolean;
};
export type Edit = { index: number; from: number; to: number; insert: string };
export type Plan = { title: string; edits: Edit[]; detail?: string; provider?: number };

export function readActions(value: unknown, files: ProjectFile[]): Plan[] | undefined {
  if (!Array.isArray(value) || value.length > 100) return;
  for (const plan of value as Plan[]) {
    if (!plan || typeof plan.title !== 'string' || plan.title.length > 512 || !Array.isArray(plan.edits) ||
        (plan.detail !== undefined && (typeof plan.detail !== 'string' || plan.detail.length > 512 || plan.detail.includes('\0'))) ||
        (plan.provider !== undefined && (!Number.isInteger(plan.provider) || !files[plan.provider])) ||
        plan.edits.length < 1 || plan.edits.length > 256) return;
    let previous = -1, end = 0;
    for (const edit of plan.edits) {
      if (!edit || !Number.isInteger(edit.index) || !files[edit.index] || edit.index < previous ||
          !Number.isInteger(edit.from) || !Number.isInteger(edit.to) || edit.from < 0 ||
          edit.from < (edit.index === previous ? end : 0) || edit.to < edit.from ||
          edit.to > files[edit.index]!.source.length || typeof edit.insert !== 'string' ||
          edit.insert.includes('\0') || edit.insert.length > 262144) return;
      previous = edit.index;
      end = edit.to;
    }
  }
  return value;
}
export function editedSource(source: string, edits: Edit[]) {
  return edits.reduceRight((text, edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to), source);
}
