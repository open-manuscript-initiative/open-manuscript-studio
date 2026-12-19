import { fileIndex } from '../../../model/codeFiles';
import { canRun, maxOutput } from '../runtime/protocol';
import type { ProjectFile } from './project';

export type ProjectCase = { name: string; entry: number; expected: string; fixtures: Map<number, string> };

// Test data is part of the project, never a request to execute on load.
// Fixtures replace text only inside the snapshot for a single test.
export function readCases(files: ProjectFile[]) {
  const index = fileIndex(files);
  const cases: ProjectCase[] = [];
  const invalid: string[] = [];
  for (const file of files) {
    if (file.language !== 'json' || !file.name.endsWith('.test.json')) continue;
    const start = cases.length;
    try {
      const suite: unknown = JSON.parse(file.source);
      if (!Array.isArray(suite) || !suite.length || cases.length + suite.length > 64 ||
          index.lookup(file.name).length !== 1) throw new RangeError();
      for (const { name, entry, expected, fixtures = {} } of suite) {
        const ids = typeof entry === 'string' ? index.lookup(entry) : [];
        if (typeof name !== 'string' || !name.trim() || name.length > 128 ||
            ids.length !== 1 || !canRun(files[ids[0]!]!.language) ||
            typeof expected !== 'string' || expected.length > maxOutput ||
            !fixtures || typeof fixtures !== 'object' || Array.isArray(fixtures)) throw new TypeError();
        const replacements = new Map<number, string>();
        for (const [path, text] of Object.entries(fixtures)) {
          const matches = index.lookup(path);
          const id = matches[0]!;
          if (matches.length !== 1 || files[id]!.language !== 'json' || replacements.has(id) ||
              typeof text !== 'string') throw new TypeError();
          JSON.parse(text);
          replacements.set(id, text);
        }
        cases.push({ name: file.name + ' · ' + name, entry: ids[0]!, expected, fixtures: replacements });
      }
    } catch { cases.length = start; invalid.push(file.name); }
  }
  return { cases, invalid };
}

export function caseFiles(files: ProjectFile[], test: ProjectCase) {
  const snapshot = files.map((file, i) => test.fixtures.has(i) ? { ...file, source: test.fixtures.get(i)! } : file);
  return [snapshot[test.entry]!, ...snapshot.filter((_, i) => i !== test.entry)];
}

export function matchesOutput(actual: string, expected: string) {
  const normalize = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return normalize(actual) === normalize(expected);
}
