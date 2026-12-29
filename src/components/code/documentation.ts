import { markdownLanguage } from '@codemirror/lang-markdown';
import { sha256HexSync } from '../../model/stateDigest';
import { validProjectPath, languages, type CodeLanguage } from '../../model/codeFiles';
import { manuscriptOutput, sourceDigest, type SourceUnit } from '../../editor/codeDocument';
import { privateLatexSource } from '../../../scripts/code-tools/privateArchive.mjs';
import { observationFile, readObservations } from './apiInspection';
import { resolveApi } from './apiResolution';
import { analyzeApi, type ApiSymbols } from './apiSymbols';
import { withinBudget } from './checks/project';
import { readCases, caseFiles, matchesOutput } from './checks/projectCases';
import type { LocalOutcome } from './runtime/localRun';
import { canRun, maxOutput, maxSource } from './runtime/protocol';
import type { OmiTableBlockData } from '../../types/omi';
import { nativeDocumentationFile, nativeDocumentationBundle, type NativeParagraph } from './nativeDocumentation';
import { createStoreZip, textZipEntry } from '../../services/simpleZip';

export const documentationFile = 'omi.documentation.json';
export const apiFile = 'omi-api.md';
export const evidenceFile = 'omi-test-report.md';
const releaseFile = 'omi-release.json';
const maxLinks = 256;
const utf8 = new TextEncoder();
const hash = (value: string) => sha256HexSync(utf8.encode(value));
const digest = /^[a-f0-9]{64}$/;
export type DocLink = { doc: string; source: string; symbol: string; sourceDigest: string; docDigest: string; kind?: 'paragraph' };
export type DocTarget = Pick<DocLink, 'doc'|'source'|'symbol'|'kind'>;
export type DocManifest = { version: 1; links: DocLink[] };
export type DocStatus = 'current' | 'changed' | 'missing' | 'ambiguous';
const normalized = (name: string) => name.normalize('NFC').toLowerCase();
const samePath = (a: string, b: string) => normalized(a) === normalized(b);
export function uniqueFile(files: readonly SourceUnit[], path: string) {
  const found = files.filter(file => samePath(file.name, path));
  return found.length === 1 && found[0]!.name === path ? found[0] : undefined;
}
function generated(name: string) { return [documentationFile, apiFile, evidenceFile, observationFile, releaseFile, nativeDocumentationFile].some(path => samePath(path, name)); }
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
    if (!link || (link.kind === 'paragraph' ? Object.keys(link).length !== 6 || typeof link.doc !== 'string' || !link.doc || link.doc.length > 256 || /[\p{Cc}\p{Cf}]/u.test(link.doc) : link.kind !== undefined || Object.keys(link).length !== 5 || !safePath(link.doc) || samePath(link.doc, link.source)) || !safePath(link.source) ||
        typeof link.symbol !== 'string' || link.symbol.length > 1284 || /[\p{Cc}]/u.test(link.symbol) ||
        typeof link.sourceDigest !== 'string' || !digest.test(link.sourceDigest) ||
        typeof link.docDigest !== 'string' || !digest.test(link.docDigest)) throw Error('Invalid documentation link');
    const key = linkKey(link);
    if (seen.has(key)) throw Error('Duplicate documentation link');
    seen.add(key);
  }
  return data;
}
export const linkKey = (link: DocTarget) => JSON.stringify([link.kind ?? 'markdown', link.doc, link.source, link.symbol]);
const symbolCache = new WeakMap<SourceUnit, { source: string; language: string; report: ApiSymbols }>();
export function docSymbols(file: SourceUnit): ApiSymbols {
  const cached = symbolCache.get(file);
  if (cached?.source === file.source && cached.language === file.language) return cached.report;
  const report: ApiSymbols = safeFile(file) ? analyzeApi(file) : { entries: [], partial: true, coverage: 'document' };
  symbolCache.set(file, { source: file.source, language: file.language, report });
  return report;
}
function resolveSymbol(file: SourceUnit, symbol: string) {
  if (!symbol) return { offset: 0 };
  const { entries, partial } = docSymbols(file);
  const matches = entries.filter(entry => entry.key === symbol);
  return !partial && matches.length === 1 ? matches[0] : undefined;
}
function resolveDocumentation(files: SourceUnit[], target: DocTarget, paragraphs: NativeParagraph[]) {
  if (target.kind === 'paragraph') {
    const matches = paragraphs.filter(row => row.id === target.doc);
    return matches.length === 1 ? matches[0]!.digest : undefined;
  }
  const doc = uniqueFile(files, target.doc);
  return doc && doc.language === 'markdown' && safePath(doc.name) && safeFile(doc) ? sourceDigest(doc.language, doc.source) : undefined;
}
export function linkStatus(files: SourceUnit[], link: DocLink, paragraphs: NativeParagraph[] = []): DocStatus {
  const docDigest = resolveDocumentation(files, link, paragraphs), source = uniqueFile(files, link.source);
  if (!docDigest || !source || !safeFile(source)) return 'missing';
  if (!resolveSymbol(source, link.symbol)) return 'ambiguous';
  return sourceDigest(source.language, source.source) === link.sourceDigest &&
    docDigest === link.docDigest ? 'current' : 'changed';
}
export function reviewLink(files: SourceUnit[], manifest: DocManifest, target: DocTarget, paragraphs: NativeParagraph[] = []): DocManifest {
  const docDigest = resolveDocumentation(files, target, paragraphs), source = uniqueFile(files, target.source);
  if (!docDigest || !source || !safePath(source.name) || (target.kind !== 'paragraph' && samePath(target.doc, source.name)) ||
      !safeFile(source) || !resolveSymbol(source, target.symbol)) throw Error('Missing or ambiguous target');
  const link: DocLink = { doc: target.doc, source: target.source, symbol: target.symbol,
    ...(target.kind === 'paragraph' ? { kind: 'paragraph' } : {}), sourceDigest: sourceDigest(source.language, source.source), docDigest };
  const links = [...manifest.links.filter(row => linkKey(row) !== linkKey(link)), link];
  if (links.length > maxLinks) throw Error('Too many links');
  return { version: 1, links };
}
export function sourceOffset(file: SourceUnit, symbol: string) { return resolveSymbol(file, symbol)?.offset; }

function literal(text: string) { return text.replace(/[\r\n]/g, ' ').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]!)).replace(/[\\`*_{}[\]#|!]/g, '\\$&'); }
export function apiDocumentation(files: SourceUnit[]) {
  const inputs = documentationSources(files).filter(file => file.language !== 'markdown' && file.language !== 'text');
  if (!inputs.length || !withinBudget(inputs) || inputs.some(file => !safeFile(file) || !uniqueFile(files, file.name))) throw Error('API generation unavailable');
  inputs.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const reports = inputs.map(docSymbols);
  const resolution = resolveApi(inputs,reports);
  const lines = ['# API declaration index', '', 'A module match identifies a file. Declaration matches are source candidates, not proof of public visibility or runtime execution. Projected names, possible targets and unresolved sites require review.'];
  for (const [i,file] of inputs.entries()) {
    const { entries, partial, coverage } = reports[i]!;
    if (partial) throw Error('Partial declaration index');
    lines.push('', '## ' + literal(file.name), '', 'SHA-256: ' + sourceDigest(file.language, file.source), 'Coverage: ' + coverage);
    let at = 0, line = 1;
    for (const item of resolution[i]!) {
      while (at < item.from) if (file.source[at++] === '\n') line++;
      const paths = item.targets.map(t => literal(t.path) + ':' + t.line);
      lines.push('- [' + item.state + '] ' + literal(item.subject) + ' (line ' + line + ')' + (paths.length ? ' → ' + paths.join(', ') : ''));
    }
    if (resolution[i]!.some(item=>item.state==='inactive' && item.subject==='vendor copy')) continue;
    for (const row of entries) {
      lines.push('- ' + (row.projectedBy ? '[projected] ' : '') + literal(row.name) + ' (line ' + row.line + '): ' + literal(row.signature) + (row.visibility ? ' [' + literal(row.visibility) + ']' : ''));
      if (row.parameters) lines.push('  - Parameters: ' + literal(row.parameters));
      if (row.result) lines.push('  - Declared return: ' + literal(row.result));
      if (row.documentation) lines.push('  - ' + literal(row.documentation));
      for (const tag of row.tags ?? []) lines.push('  - @' + tag.name + ': ' + literal(tag.text));
    }
  }
  const text = lines.join('\n') + '\n';
  if (utf8.encode(text).length > 256 * 1024) throw Error('API index too large');
  return text;
}
export function testSnapshot(files: SourceUnit[], paragraphs: NativeParagraph[] = []) {
  const inputs = documentationSources(files);
  if (!withinBudget(inputs) || inputs.some(file => !safeFile(file) || !uniqueFile(files, file.name))) throw Error('Invalid test snapshot');
  const sorted = [...inputs].sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const linked = readDocumentation(files).links.filter(link => link.kind === 'paragraph').map(link => link.doc);
  const native = linked.length ? nativeDocumentationBundle(paragraphs, linked) : '';
  const descriptors = sorted.map(file => [file.name, file.language, sourceDigest(file.language, file.source)]);
  return { files: sorted, native, digest: hash(JSON.stringify(native ? [descriptors, hash(native)] : descriptors)) };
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
  run: (project: SourceUnit[], signal: AbortSignal) => Promise<LocalOutcome>, paragraphs: NativeParagraph[] = []): Promise<Evidence> {
  const snapshot = testSnapshot(files, paragraphs);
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
export function releaseSnapshot(files: SourceUnit[], manifest: DocManifest, version: string, evidence: Evidence, paragraphs: NativeParagraph[] = []) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version) || version.length > 64 ||
      !manifest.links.length || manifest.links.some(link => linkStatus(files, link, paragraphs) !== 'current')) throw Error('Release requires reviewed documentation');
  const snapshot = testSnapshot(files, paragraphs);
  const tests = planTests(snapshot.files);
  if (evidence.digest !== snapshot.digest || tests.length !== evidence.rows.length || evidence.rows.some((row, i) => row.status !== 'pass' ||
        row.name !== tests[i]!.name || row.entry !== tests[i]!.project[0]!.name)) throw Error('Release requires current successful tests');
  const observations = uniqueFile(files, observationFile);
  if (files.some(file => samePath(file.name, observationFile))) {
    if (!observations || observations.language !== 'markdown') throw Error('Invalid API report');
    readObservations(snapshot.files,observations.source);
  }
  const api = uniqueFile(files, apiFile);
  if (files.some(file => samePath(file.name, apiFile)) && (!api || api.source !== apiDocumentation(files))) throw Error('Stale API documentation');
  if (files.some(file => samePath(file.name, releaseFile) || samePath(file.name, nativeDocumentationFile)) || !withinBudget(files) ||
      files.some(file => !safeFile(file) || !uniqueFile(files, file.name)) ||
      JSON.stringify(readDocumentation(files)) !== JSON.stringify(manifest)) throw Error('Invalid release files');
  // Reject file/directory collisions, including case-folded paths.
  const entries = files.filter(file => !samePath(file.name, evidenceFile)).map(file => textZipEntry(file.name, file.source));
  entries.push(textZipEntry(evidenceFile, evidenceMarkdown(evidence)));
  if (snapshot.native) entries.push(textZipEntry(nativeDocumentationFile, snapshot.native));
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
