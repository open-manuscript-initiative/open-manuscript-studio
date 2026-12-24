import { parser as json } from '@lezer/json';
import { dependencyImpact } from './dependencyImpact';
import { fileIndex } from '../../../model/codeFiles';
import { canRun, maxOutput } from '../runtime/protocol';
import type { ProjectFile, ProjectReport } from './project';

export type ProjectCase = { key: string; suite: number; position: number; name: string; entry: number; expected: string; fixtures: Map<number, string> };

// Test data is part of the project, never a request to execute on load.
// Fixtures replace text only inside the snapshot for a single test.
export function readCases(files: ProjectFile[]) {
  const index = fileIndex(files);
  const cases: ProjectCase[] = [];
  const invalid: string[] = [];
  for (const [suiteIndex, file] of files.entries()) {
    if (file.language !== 'json' || !file.name.endsWith('.test.json')) continue;
    const start = cases.length;
    try {
      const suite: unknown = JSON.parse(file.source);
      if (!Array.isArray(suite) || !suite.length || cases.length + suite.length > 64 ||
          index.lookup(file.name).length !== 1) throw new RangeError();
      const occurrences = new Map<string, number>();
      for (const [position, { name, entry, expected, fixtures = {} }] of suite.entries()) {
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
        // File indexes change on tab switches. Only keep identities across edits,
        // never reuse old outputs or a previous pass as a current result.
        const identity = JSON.stringify([file.name, name, entry]);
        const ordinal = (occurrences.get(identity) ?? 0) + 1;
        occurrences.set(identity, ordinal);
        cases.push({ key: identity + ordinal, suite: suiteIndex, position,
          name: file.name + ' · ' + name + (ordinal > 1 ? ' #' + ordinal : ''),
          entry: ids[0]!, expected, fixtures: replacements });
      }
    } catch { cases.length = start; invalid.push(file.name); }
  }
  return { cases, invalid };
}

export function caseFiles(files: ProjectFile[], test: ProjectCase) {
  const snapshot = files.map((file, i) => test.fixtures.has(i) ? { ...file, source: test.fixtures.get(i)! } : file);
  return [snapshot[test.entry]!, ...snapshot.filter((_, i) => i !== test.entry)];
}

export function affectedTests(cases: ProjectCase[], reports: ProjectReport) {
  const graph = dependencyImpact(reports);
  // A fixture shadows the active JSON file for this case only.
  const tests = cases.filter(test => test.suite === 0 || test.entry === 0 ||
    (!test.fixtures.has(0) && graph.dependsOnDraft(test.entry)));
  return { tests, incomplete: graph.incomplete };
}

export function testLocation(source: string, position: number) {
  const node = json.parse(source).topNode.getChild('Array')?.getChildren('Object')[position];
  return node ? { from: node.from, to: node.to } : { from: 0, to: 0 };
}

const normalize = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
export function matchesOutput(actual: string, expected: string) {
  return !firstDifference(expected, actual);
}

// Count Unicode code points, even when two characters share a high surrogate.
// Stop at the first difference so long or repetitive output stays linear.
export function firstDifference(expected: string, actual: string) {
  const left = normalize(expected), right = normalize(actual);
  let line = 1, column = 1;
  for (let i = 0; i < Math.max(left.length, right.length);) {
    const a = left.codePointAt(i), b = right.codePointAt(i);
    if (a !== b) {
      const symbol = (point: number | undefined) => point === undefined ? '∅' :
        point === 32 ? '␠' : JSON.stringify(String.fromCodePoint(point));
      return { line, column, expected: symbol(a), actual: symbol(b) };
    }
    if (a === 10) { line++; column = 1; } else column++;
    i += a! > 0xffff ? 2 : 1;
  }
}

// Compare named snapshots, not tab indices. Visit only the dependency closure
// of each case, stopping at fixture replacements. A renamed entry or an edited
// suite is itself a change, even if the script text stayed the same.
export function changedTests(before: ProjectFile[], files: ProjectFile[], cases: ProjectCase[], reports: ProjectReport) {
  const previous = new Map(before.map(file => [file.name, file]));
  const changed = files.map(file => {
    const saved = previous.get(file.name);
    return !saved || saved.language !== file.language || saved.source !== file.source;
  });
  return cases.filter(test => {
    if (changed[test.suite]) return true;
    const reachable = new Set([test.entry]);
    for (const index of reachable) {
      if (test.fixtures.has(index)) continue;
      if (changed[index]) return true;
      for (const link of reports[index]!.links) reachable.add(link);
    }
    return false;
  });
}
