export const renameLanguages: readonly string[];
export function validRename(language: string, name: string): boolean;
export function checkedRename(language: string, files: readonly { name: string; source: string }[],
  position: number, next: string, ranges: unknown): { index: number; from: number; to: number; after: string }[] | undefined;
