import { markdownLanguage } from '@codemirror/lang-markdown';
import { sha256HexSync } from '../../model/stateDigest';
import { validProjectPath, languages, type CodeLanguage } from '../../model/codeFiles';
import { manuscriptOutput, sourceDigest, type SourceUnit } from '../../editor/codeDocument';
import { privateLatexSource } from '../../../scripts/code-tools/privateArchive.mjs';
import { outline, grammars } from './checks/outline';
import { withinBudget } from './checks/project';
import { readCases, caseFiles, matchesOutput } from './checks/projectCases';
import type { LocalOutcome } from './runtime/localRun';
import { canRun, maxOutput, maxSource } from './runtime/protocol';
import type { OmiTableBlockData } from '../../types/omi';
import { createStoreZip, textZipEntry } from '../../services/simpleZip';

export const documentationFile = 'omi.documentation.json';
export const apiFile = 'omi-api.md';
export const evidenceFile = 'omi-test-report.md';
const releaseFile = 'omi-release.json';
const maxLinks = 256;
const utf8 = new TextEncoder();
const hash = (value: string) => sha256HexSync(utf8.encode(value));
const digest = /^[a-f0-9]{64}$/;
export type DocLink = { doc: string; source: string; symbol: string; sourceDigest: string; docDigest: string };
export type DocManifest = { version: 1; links: DocLink[] };
export type DocStatus = 'current' | 'changed' | 'missing' | 'ambiguous';
const normalized = (name: string) => name.normalize('NFC').toLowerCase();
const samePath = (a: string, b: string) => normalized(a) === normalized(b);
export function uniqueFile(files: readonly SourceUnit[], path: string) {
  const found = files.filter(file => samePath(file.name, path));
  return found.length === 1 && found[0]!.name === path ? found[0] : undefined;
}
function generated(name: string) { return [documentationFile, apiFile, evidenceFile, releaseFile].some(path => samePath(path, name)); }
export function documentationSources(files: SourceUnit[]) {
  return files.filter(file => !generated(file.name));
}
function safeFile(file: SourceUnit) {
  return validProjectPath(file.name) && !file.source.includes('\0') && !privateLatexSource(file.name, file.source);
}
function safePath(value: unknown): value is string {
  return typeof value === 'string' && validProjectPath(value) && !generated(value);
}
export function readDocumentation(files: SourceUnit[]): DocManifest {
  const entries = files.filter(file => samePath(file.name, documentationFile));
  if (!entries.length) return { version: 1, links: [] };
  if (entries.length !== 1 || entries[0]!.name !== documentationFile || entries[0]!.language !== 'json' || entries[0]!.source.length > 256 * 1024) throw Error('Invalid documentation manifest');
  const data = JSON.parse(entries[0]!.source) as DocManifest;
  if (!data || data.version !== 1 || Object.keys(data).length !== 2 || !Array.isArray(data.links) || data.links.length > maxLinks) throw Error('Invalid documentation manifest');
  const seen = new Set<string>();
  for (const link of data.links) {
    if (!link || Object.keys(link).length !== 5 || !safePath(link.doc) || !safePath(link.source) || samePath(link.doc, link.source) ||
        typeof link.symbol !== 'string' || link.symbol.length > 1284 || /[\p{Cc}]/u.test(link.symbol) ||
        typeof link.sourceDigest !== 'string' || !digest.test(link.sourceDigest) ||
        typeof link.docDigest !== 'string' || !digest.test(link.docDigest)) throw Error('Invalid documentation link');
    const key = linkKey(link);
    if (seen.has(key)) throw Error('Duplicate documentation link');
    seen.add(key);
  }
  return data;
}
export const linkKey = (link: Pick<DocLink,'doc'|'source'|'symbol'>) => JSON.stringify([link.doc, link.source, link.symbol]);
export type DocSymbol = { key: string; name: string; line: number; offset: number; signature: string };
const symbolCache = new WeakMap<SourceUnit, { source: string; language: string; report: { entries: DocSymbol[]; partial: boolean } }>();
export function docSymbols(file: SourceUnit): { entries: DocSymbol[]; partial: boolean } {
  const cached = symbolCache.get(file);
  if (cached?.source === file.source && cached.language === file.language) return cached.report;
  if (!Object.hasOwn(grammars, file.language) || !safeFile(file)) return { entries: [], partial: true };
  const result = outline([file]);
  const entries = (result?.items ?? []).map(item => {
    const name = [item.owner, file.source.slice(item.from, item.to)].filter(Boolean).join('.');
    const lineStart = file.source.lastIndexOf('\n', item.from - 1) + 1;
    const lineEnd = file.source.indexOf('\n', item.to);
    return { key: JSON.stringify([item.kind, name]), name, line: item.line, offset: item.from,
      signature: file.source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim().slice(0, 400) };
  });
  const report = { entries, partial: !result || result.partial };
  symbolCache.set(file, { source: file.source, language: file.language, report });
  return report;
}
function resolveSymbol(file: SourceUnit, symbol: string) {
  if (!symbol) return { offset: 0 };
  const { entries, partial } = docSymbols(file);
  const matches = entries.filter(entry => entry.key === symbol);
  return !partial && matches.length === 1 ? matches[0] : undefined;
}
export function linkStatus(files: SourceUnit[], link: DocLink): DocStatus {
  const doc = uniqueFile(files, link.doc), source = uniqueFile(files, link.source);
  if (!doc || !source || doc.language !== 'markdown' || !safeFile(doc) || !safeFile(source)) return 'missing';
  if (!resolveSymbol(source, link.symbol)) return 'ambiguous';
  return sourceDigest(source.language, source.source) === link.sourceDigest &&
    sourceDigest(doc.language, doc.source) === link.docDigest ? 'current' : 'changed';
}
export function reviewLink(files: SourceUnit[], manifest: DocManifest, target: Pick<DocLink,'doc'|'source'|'symbol'>): DocManifest {
  const doc = uniqueFile(files, target.doc), source = uniqueFile(files, target.source);
  if (!doc || !source || doc.language !== 'markdown' || !safePath(doc.name) || !safePath(source.name) ||
      samePath(doc.name, source.name) || !safeFile(doc) || !safeFile(source) || !resolveSymbol(source, target.symbol)) throw Error('Missing or ambiguous target');
  const link: DocLink = { ...target, sourceDigest: sourceDigest(source.language, source.source), docDigest: sourceDigest(doc.language, doc.source) };
  const links = [...manifest.links.filter(row => linkKey(row) !== linkKey(link)), link];
  if (links.length > maxLinks) throw Error('Too many links');
  return { version: 1, links };
}
export function sourceOffset(file: SourceUnit, symbol: string) { return resolveSymbol(file, symbol)?.offset; }

function literal(text: string) { return text.replace(/[\r\n]/g, ' ').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]!)).replace(/[\\`*_{}[\]#|!]/g, '\\$&'); }
export function apiDocumentation(files: SourceUnit[]) {
  const inputs = documentationSources(files).filter(file => Object.hasOwn(grammars, file.language));
  if (!inputs.length || !withinBudget(inputs) || inputs.some(file => !safeFile(file) || !uniqueFile(files, file.name))) throw Error('API generation unavailable');
  const lines = ['# API declaration index', '', 'Generated from syntax declarations; not a public-export or type-contract guarantee.'];
  for (const file of inputs.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const { entries, partial } = docSymbols(file);
    if (partial) throw Error('Partial declaration index');
    lines.push('', '## ' + literal(file.name), '', 'SHA-256: ' + sourceDigest(file.language, file.source));
    for (const row of entries) lines.push('- ' + literal(row.name) + ' (line ' + row.line + '): ' + literal(row.signature));
  }
  const text = lines.join('\n') + '\n';
  if (utf8.encode(text).length > 256 * 1024) throw Error('API index too large');
  return text;
}
export function testSnapshot(files: SourceUnit[]) {
  const inputs = documentationSources(files);
  if (!withinBudget(inputs) || inputs.some(file => !safeFile(file) || !uniqueFile(files, file.name))) throw Error('Invalid test snapshot');
  const sorted = [...inputs].sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { files: sorted, digest: hash(JSON.stringify(sorted.map(file => [file.name, file.language, sourceDigest(file.language, file.source)]))) };
}
export type Evidence = { digest: string; rows: { name: string; entry: string; status: string }[] };
type PlannedTest = { name: string; project: SourceUnit[]; expected: string };
// Only a top-level, explicitly marked fence is executable. A conventional
// Markdown fence is never executed, including nested examples inside it.
// The expected-output fence must follow immediately (optional blank lines).
function examples(files: SourceUnit[]) {
  const tests: PlannedTest[] = [];
  for (const doc of files.filter(file => file.language === 'markdown')) {
    const text = doc.source.replace(/\r\n?/g, '\n');
    const root = markdownLanguage.parser.parse(text).topNode;
    for (let node = root.firstChild; node; node = node.nextSibling) {
      // Only direct document children, never HTML comments, quoted/list-nested
      // fences or the contents of another fenced example.
      if (node.name !== 'FencedCode') continue;
      const info = node.getChild('CodeInfo');
      const marker = info && /^([a-z]+) omi-test$/.exec(text.slice(info.from, info.to).trim());
      if (!marker) continue;
      const language = marker[1] as CodeLanguage;
      if (!canRun(language) || node.getChildren('CodeMark').length !== 2) throw Error('Invalid example fence');
      const firstNewline = text.indexOf('\n', info.to);
      const closing = node.getChildren('CodeMark')[1]!;
      const source = text.slice(firstNewline + 1, text.lastIndexOf('\n', closing.from - 1));
      const at = text.slice(0, firstNewline + 1).split('\n').length;
      const output = node.nextSibling;
      const outputInfo = output?.getChild('CodeInfo');
      if (!output || output.name !== 'FencedCode' || !outputInfo || text.slice(outputInfo.from, outputInfo.to).trim() !== 'omi-output' ||
          output.getChildren('CodeMark').length !== 2 || text.slice(node.to, output.from).trim()) throw Error('Missing example expected output');
      const outputStart = text.indexOf('\n', outputInfo.to);
      const outputEnd = output.getChildren('CodeMark')[1]!;
      const expected = text.slice(outputStart + 1, text.lastIndexOf('\n', outputEnd.from - 1));
      node = output;
      const name = doc.name + '.omi-example-' + at + '.' + languages[language][0];
      if (!source.trim() || utf8.encode(source).length > maxSource || expected.length > maxOutput ||
          !validProjectPath(name) || files.some(file => samePath(file.name, name)) || tests.length >= 32) throw Error('Invalid example');
      const entry: SourceUnit = { id: name, name, language, source };
      const project = [entry, ...files];
      if (!withinBudget(project)) throw Error('Example exceeds project budget');
      tests.push({ name: doc.name + ' · example line ' + at, project, expected });
    }
  }
  return tests;
}
function planTests(files: SourceUnit[]): PlannedTest[] {
  const { cases, invalid } = readCases(files);
  if (invalid.length) throw Error('Invalid test cases');
  const tests = cases.map(item => ({ name: item.name, project: caseFiles(files, item) as SourceUnit[], expected: item.expected }));
  tests.push(...examples(files));
  if (!tests.length) throw Error('Missing tests');
  return tests;
}
export async function testDocumentation(files: SourceUnit[], signal: AbortSignal,
  run: (project: SourceUnit[], signal: AbortSignal) => Promise<LocalOutcome>): Promise<Evidence> {
  const snapshot = testSnapshot(files);
  const tests = planTests(snapshot.files);
  const rows: Evidence['rows'] = [];
  for (const item of tests) {
    signal.throwIfAborted();
    const result = await run(item.project, signal);
    signal.throwIfAborted();
    rows.push({ name: item.name, entry: item.project[0]!.name,
      status: result.status === 'done' ? matchesOutput(result.output, item.expected) ? 'pass' : 'mismatch' : result.status });
  }
  return { digest: snapshot.digest, rows };
}
export function evidenceMarkdown(evidence: Evidence) {
  return ['# Local test evidence', '', 'Snapshot SHA-256: ' + evidence.digest,
    'Recorded results are not a signed attestation.', '', ...evidence.rows.map(row => '- ' + literal(row.name) + ' · ' + literal(row.entry) + ': ' + row.status)].join('\n') + '\n';
}
export function evidenceTable(evidence: Evidence, labels: readonly [string, string, string, string]): OmiTableBlockData {
  return { kind: 'table', headerRows: 1, caption: labels[3] + ' · SHA-256: ' + evidence.digest,
    cells: [[...labels.slice(0, 3)], ...evidence.rows.map(row => [row.name, row.entry, row.status].map(manuscriptOutput))] };
}
export function releaseSnapshot(files: SourceUnit[], manifest: DocManifest, version: string, evidence: Evidence) {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(version) || version.length > 64 ||
      !manifest.links.length || manifest.links.some(link => linkStatus(files, link) !== 'current')) throw Error('Release requires reviewed documentation');
  const snapshot = testSnapshot(files);
  const tests = planTests(snapshot.files);
  if (evidence.digest !== snapshot.digest || tests.length !== evidence.rows.length || evidence.rows.some((row, i) => row.status !== 'pass' ||
        row.name !== tests[i]!.name || row.entry !== tests[i]!.project[0]!.name)) throw Error('Release requires current successful tests');
  const api = uniqueFile(files, apiFile);
  if (files.some(file => samePath(file.name, apiFile)) && (!api || api.source !== apiDocumentation(files))) throw Error('Stale API documentation');
  if (files.some(file => samePath(file.name, releaseFile)) || !withinBudget(files) ||
      files.some(file => !safeFile(file) || !uniqueFile(files, file.name)) ||
      JSON.stringify(readDocumentation(files)) !== JSON.stringify(manifest)) throw Error('Invalid release files');
  // Reject file/directory collisions, including case-folded paths.
  const entries = files.filter(file => !samePath(file.name, evidenceFile)).map(file => textZipEntry(file.name, file.source));
  entries.push(textZipEntry(evidenceFile, evidenceMarkdown(evidence)));
  const paths = new Set([...entries.map(entry => normalized(entry.name)), releaseFile]);
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) if (paths.has(parts.slice(0,i).join('/'))) throw Error('Conflicting paths');
  }
  entries.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  entries.push(textZipEntry(releaseFile, JSON.stringify({ version, format: 'omi-development-release/1', snapshot: snapshot.digest,
    files: entries.map(entry => ({ path: entry.name, sha256: sha256HexSync(entry.bytes) })) }, null, 2) + '\n'));
  return entries;
}
export function releaseZip(entries: ReturnType<typeof releaseSnapshot>) {
  return createStoreZip(entries, new Date(2000,0,1));
}
