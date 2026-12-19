export type RenameEdit = { index: number; from: number; to: number; before: string; after: string };
export type RenameReport = RenameEdit[] | 'conflict' | 'incomplete' | 'unsupported';
export const renameLimit = 512;

export function validRename(previous: string, name: string) {
  const extension = previous.slice(previous.lastIndexOf('.'));
  return previous !== name && previous.includes('.') && name.length <= 255 &&
    name.slice(name.lastIndexOf('.')) === extension && /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. -]*$/u.test(name);
}

// Only ordered, bounded, non-overlapping edits to the exact preview text.
export function readRename(value: unknown, files: readonly { source: string }[]): RenameReport | undefined {
  if (value === 'conflict' || value === 'incomplete' || value === 'unsupported') return value;
  if (!Array.isArray(value) || value.length > renameLimit) return;
  let last = -1;
  let end = 0;
  for (const edit of value) {
    if (!edit || typeof edit !== 'object') return;
    const { index, from, to, before, after } = edit;
    if (!Number.isInteger(index) || index < 0 || index >= files.length || index < last ||
        !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > files[index]!.source.length ||
        (last === index && from < end) || to - from > 512 || files[index]!.source.slice(from, to) !== before ||
        typeof after !== 'string' || !after || after.length > 512 || /[\p{Cc}\p{Cf}]/u.test(after)) return;
    last = index;
    end = to;
  }
  return value;
}
