export const packageLanguages: readonly string[];
export function typePackages(language: string, files: readonly { name: string; source: string }[]): {
  libraries: Map<string, { id: string; version: string; path: string }>;
  excluded: Set<string>;
  missing: string[];
  inactive: string[];
  invalid: boolean;
};
