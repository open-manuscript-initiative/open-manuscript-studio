import { assetBudget, checkAssets, latexAsset, latexText, maxAssets, safeName, type LatexAsset } from './latexAssets';
import { relativePath } from '../model/codeFiles';
import { OdtZip } from '../services/odtZip';
import { createStoreZip, textZipEntry } from '../services/simpleZip';
import { latexContext, MacroLimit, scanLatex, type SourceDirective } from './latexMacros';

export type LatexFile = { name: string; source: string };
export type FileIssue = { name: string; line: number; target: string;
  reason: 'missing' | 'external' | 'cycle' | 'computed' | 'limit' | 'excluded' };
const maxFiles = 128;
const maxBytes = 2 * 1024 * 1024;
const textFile = latexText;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function validateLatexFiles(files: LatexFile[]) {
  if (!files.length || files.length > maxFiles || !files.some(f => /\.tex$/i.test(f.name))) throw Error('sources');
  let remaining = maxBytes;
  const seen = new Set<string>();
  for (const { name, source } of files) {
    const key = name.normalize().toLowerCase();
    if (!textFile.test(name) || !safeName(name) || seen.has(key) ||
        typeof source !== 'string' || source.includes('\0') || /^(?:\uFEFF)?% OMI(?:-ARCHIVE|-LINK|:|-(?:PACKAGE|END))/m.test(source)) throw Error('source');
    remaining -= new TextEncoder().encode(source).length;
    if (remaining < 0) throw Error('size');
    seen.add(key);
  }
}

// Reuse the bounded ZIP reader. Check CRCs and the actual inflated byte
// count. Non-source payloads are opaque and never run during import.
export async function readLatexFiles(selection: File[]) {
  const files: LatexFile[] = [];
  const assets: LatexAsset[] = [];
  let left = maxBytes, binary = assetBudget;
  function add(name: string, bytes: Uint8Array) {
    if (textFile.test(name)) {
      left -= bytes.length;
      if (files.length >= maxFiles || left < 0) throw Error('sources');
      files.push({ name, source: decoder.decode(bytes) });
    } else {
      binary -= bytes.length;
      if (assets.length >= maxAssets || binary < 0) throw Error('assets');
      assets.push(latexAsset(name, bytes));
    }
  }
  if (selection.length === 1 && /\.zip$/i.test(selection[0]!.name)) {
    const file = selection[0]!;
    if (file.size > 16 * 1024 * 1024) throw Error('archive');
    const zip = new OdtZip(await file.arrayBuffer(), { entries: 512, totalBytes: 32 * 1024 * 1024 });
    for (const name of zip.names()) {
      if (name.endsWith('/')) continue;
      add(name, await zip.data(name));
    }
  } else {
    if (selection.length > maxFiles + maxAssets || selection.reduce((sum, f) => sum + f.size, 0) > maxBytes + assetBudget) throw Error('size');
    for (const file of selection) add(file.name, new Uint8Array(await file.arrayBuffer()));
  }
  validateLatexFiles(files);
  const candidates = files.filter(f => /\.tex$/i.test(f.name));
  const main = candidates.find(f => /(?:^|\/)main\.tex$/i.test(f.name)) ??
    candidates.find(f => /\\begin\{document\}/.test(f.source)) ?? candidates[0]!;
  checkAssets(files, assets);
  return { files, main: main.name, assets };
}

export function latexZip(files: LatexFile[], assets: LatexAsset[] = []) {
  validateLatexFiles(files);
  const bytes = createStoreZip([...files.map(f => textZipEntry(f.name, f.source)), ...checkAssets(files, assets)]);
  return new Blob([Uint8Array.from(bytes)], { type: 'application/zip' });
}

type Segment = { begin: number; end: number; name: string; offset: number };
type Scan = { directives: SourceDirective[]; definitions: ReturnType<typeof scanLatex>['definitions']; lines: number[] };

function floor<T>(list: T[], test: (item: T) => boolean) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (test(list[i]!)) lo = i + 1;
    else hi = i;
  }
  return lo - 1;
}

// A virtual stream is used only for analysis. Each physical occurrence has
// its own segment, even when two chapters include the same source file.
export function assembleLatex(files: LatexFile[], main: string) {
  validateLatexFiles(files);
  const table = new Map(files.map(f => [f.name.normalize(), f]));
  if (!/\.tex$/i.test(main) || !files.some(f => f.name === main)) throw Error('main');
  const scanned = new Map<string, Scan>();
  const bibliographies = new Set<string>();
  // The path expander only knows declarations encountered so far. Its
  // result is still subject to the same virtual path and file checks.
  const paths = latexContext('');
  const packages = new Set<string>(), active = new Set<string>();
  const issues: FileIssue[] = [];
  const segments: Segment[] = [];
  const chunks: string[] = [];
  let size = 0, visits = 0, steps = 0;
  let only: Set<string> | undefined;
  function location(name: string, offset: number) {
    return { name, line: 1 + floor(scanned.get(name)!.lines, start => start <= offset) };
  }
  function visit(file: LatexFile, declarationsOnly: boolean) {
    if (++visits > 512 || active.size >= 24) throw new MacroLimit();
    const { name, source } = file;
    active.add(name);
    let parsed = scanned.get(name);
    if (!parsed) {
      const directives: SourceDirective[] = [];
      const { definitions, setup } = scanLatex(source, directives);
      const lines = [0];
      for (const match of source.matchAll(/\r\n?|\n/g)) lines.push(match.index + match[0].length);
      parsed = { definitions: definitions.concat(setup).sort((a, b) => a.from - b.from), directives, lines };
      scanned.set(name, parsed);
    }
    let next = 0;
    function append(from: number, to: number) {
      if (from >= to) return;
      if (size + to - from > 4 * 1024 * 1024 || segments.length >= 8192) throw new MacroLimit();
      segments.push({ name, begin: size, end: size + to - from, offset: from });
      chunks.push(source.slice(from, to), '\n\n');
      size += to - from + 2;
    }
    function emit(from: number, to: number) {
      if (!declarationsOnly) append(from, to);
      // A local class or package supplies declarations, never manuscript text.
      while (next < parsed!.definitions.length && parsed!.definitions[next]!.to <= to) {
        const def = parsed!.definitions[next++]!;
        paths.define(def);
        if (declarationsOnly) append(def.from, def.to);
      }
    }
    let cursor = source.startsWith('\uFEFF') ? 1 : 0;
    for (const directive of parsed.directives) {
      if (++steps > 4096) throw new MacroLimit();
      const { command, from, to } = directive;
      // Preserve source-map offsets. A bibliography is local reference
      // data, never an input chapter or an implicit compiler attachment.
      if (command === 'bibliography' || command === 'addbibresource') {
        if (declarationsOnly) continue;
        const names = command === 'bibliography' ? directive.value.split(',') : [directive.value];
        for (const raw of names) {
          if (++steps > 4096) throw new MacroLimit();
          const target = raw.trim();
          const spec = /\.bib$/i.test(target) ? target : target + '.bib';
          const path = /^[\p{L}\p{M}\p{N}_. /-]{1,255}$/u.test(target) && relativePath(main, spec);
          const resource = path && table.get(path.normalize());
          if (resource) bibliographies.add(resource.name);
          else issues.push({ ...location(name, from), reason: path ? 'missing' : 'computed', target: target.slice(0, 255) });
        }
        continue;
      }
      emit(cursor, from);
      cursor = to;
      if (command === 'endinput') { cursor = source.length; break; }
      let value = directive.value;
      if (value.includes('\\')) {
        try {
          value = paths.path(value);
        } catch (e) {
          issues.push({ ...location(name, from), reason: e instanceof MacroLimit ? 'limit' : 'computed', target: value.slice(0, 255) });
          if (command === 'includeonly') only = new Set();
          continue;
        }
      }
      if (value.length > 8192) throw new MacroLimit();
      const names = value.split(',').map(s => s.trim());
      if (command === 'includeonly') {
        only = new Set(names.map(s => s.replace(/\.tex$/, '')));
        continue;
      }
      const extension = ['usepackage', 'RequirePackage'].includes(command) ? 'sty' :
        ['documentclass', 'LoadClass'].includes(command) ? 'cls' : 'tex';
      for (const target of extension === 'sty' ? names : [value]) {
        if (++steps > 4096) throw new MacroLimit();
        const issue = (reason: FileIssue['reason']) => issues.push({ ...location(name, from), reason, target: target.slice(0, 255) });
        if (!/^[\p{L}\p{M}\p{N}_. /-]{1,255}$/u.test(target)) { issue('computed'); continue; }
        if (command === 'include' && only && !only.has(target.replace(/\.tex$/, ''))) { issue('excluded'); continue; }
        // Ordinary LaTeX paths are relative to the main working directory,
        // including inside subfiles. Never fall back to a basename search.
        const explicit = extension === 'tex' ? /\.(?:tex|ltx|def)$/i.test(target) : target.toLowerCase().endsWith('.' + extension);
        const spec = explicit ? target : target + '.' + extension;
        const path = relativePath(main, spec);
        const child = path && table.get(path.normalize());
        if (!child) { issue(extension === 'tex' ? 'missing' : 'external'); continue; }
        if (active.has(child.name)) { issue('cycle'); continue; }
        if (extension !== 'tex') {
          if (packages.has(child.name)) continue;
          packages.add(child.name);
        }
        visit(child, declarationsOnly || extension !== 'tex');
      }
    }
    emit(cursor, source.length);
    active.delete(name);
  }
  visit(table.get(main.normalize())!, false);
  function origin(from: number, to: number) {
    const part = segments[floor(segments, s => s.begin <= from)];
    if (!part || to > part.end || to <= from) return;
    const start = part.offset + from - part.begin;
    return { ...location(part.name, start), from: start, to: start + to - from };
  }
  return { source: chunks.join(''), origin, issues, bibliographies, used: [...scanned.keys()], paths: paths.stats() };
}
