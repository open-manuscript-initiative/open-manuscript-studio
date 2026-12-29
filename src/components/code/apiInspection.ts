import { sha256HexSync } from '../../model/stateDigest';
import { manuscriptOutput, sourceDigest, type SourceUnit } from '../../editor/codeDocument';
import { memberProbe, observedMembers } from './apiMembers';
import { scripts } from './checks/project';
import { CheckSession } from './checks/workerSession';
import type { SignatureHint } from './checks/symbols';
import { inspectTools, observeImports, observeTools, sources, type Pairing } from './runtime/toolchain';

export type Inspection = 'editor' | 'members' | 'server' | 'imports' | 'types';
export const observationFile = 'omi-api-observations.md';
const encoder = new TextEncoder();
const hash = (s: string) => sha256HexSync(encoder.encode(s));
function digest(files: SourceUnit[]) {
  return hash(
    JSON.stringify(
      files
        .map(file => [file.name, file.language, sourceDigest(file.language, file.source)])
        .sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0))
    )
  );
}
const heading =
  '# API observations\n\nLocal samples only. Not attested. Other paths or inputs may produce different results.\n\n';
export function observationMarkdown(files: SourceUnit[], rows: string[]) {
  const lines = rows.map(row => '    ' + manuscriptOutput(row).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' '));
  const body = lines.join('\n') + '\n';
  const text = heading + 'Source SHA-256: ' + digest(files) + '\nReport SHA-256: ' + hash(body) + '\n\n' + body;
  if (!rows.length || rows.length > 1024 || encoder.encode(text).length > 256 * 1024) throw Error('API report limit');
  return text;
}
export function readObservations(files: SourceUnit[], source: string) {
  if (source.length > 256 * 1024 || !source.startsWith(heading)) throw Error('Invalid API report');
  const body = source.slice(source.indexOf('\n\n', heading.length) + 2, -1);
  const rows = body.split('\n').map(line => line.slice(4));
  if (observationMarkdown(files, rows) !== source) throw Error('Stale API observations');
  return rows;
}
function location(file: SourceUnit, offset: number) {
  const line = file.source.slice(0, offset).split('\n').length;
  return file.name + ':' + line + ':' + (offset - file.source.lastIndexOf('\n', offset - 1));
}
function signature(hint: SignatureHint, files: SourceUnit[]) {
  const origin = hint.origin;
  const text = hint.prefix + hint.parameters.join(hint.separator ?? ', ') + hint.suffix;
  return text.slice(0, 2048) + (origin ? ' → ' + location(files[origin.index]!, origin.from) : '');
}

// Each action is explicit. Never fall through from an unresolved query to
// execution. A fresh worker is scoped to one entry and disposed even on abort.
export async function inspectApi(
  files: SourceUnit[],
  mode: Inspection,
  positions: number[],
  signal: AbortSignal,
  pairing?: Pairing,
  worker = new CheckSession(true)
) {
  signal.throwIfAborted();
  const entry = files[0];
  if (
    !entry ||
    !sources(files) ||
    !positions.length ||
    positions.length > 64 ||
    positions.some(
      pos =>
        !Number.isSafeInteger(pos) ||
        pos < 0 ||
        pos > entry.source.length ||
        /[\uDC00-\uDFFF]/.test(entry.source.charAt(pos))
    ) ||
    (!['editor', 'members'].includes(mode) && (!pairing || pairing.remote)) ||
    ((mode === 'types' || mode === 'imports' || mode === 'members') && positions.length !== 1)
  )
    throw Error('Invalid API inspection');
  const { language } = entry;
  const inputs = files.map(({ name, language, source }) => ({ name, language, source }));
  const tools = pairing && { pairing, files: inputs, lsp: true };
  const rows = [
    '[' +
      mode +
      '] ' +
      (mode === 'editor' ? 'Studio' : mode === 'members' ? 'Studio WASM' : pairing!.imageId) +
      ' · ' +
      files.map(f => f.name).join(', '),
  ];
  let bytes = 0;
  function push(row: string) {
    bytes += encoder.encode(row).length;
    if (rows.length >= 1024 || bytes > 240 * 1024) throw Error('API report limit');
    rows.push(row);
  }
  try {
    for (const position of [...new Set(positions)]) {
      signal.throwIfAborted();
      const at = location(entry, position);
      const start = rows.length;
      if (mode === 'editor') {
        const web = ['html', 'css', 'latex'].includes(language);
        const typed = scripts.includes(language) || language === 'python';
        if (typed || web) {
          const info = await worker.symbols({ files: inputs, position, mode: 'definition' }, signal);
          signal.throwIfAborted();
          if (info && 'hits' in info) {
            for (const hit of info.hits) push(at + ' · definition → ' + location(files[hit.index]!, hit.from));
            if (info.truncated) push(at + ' · partial');
          }
        }
        if (!web) {
          const info = await worker.symbols({ files: inputs, position, mode: 'info' }, signal);
          if (info && 'hint' in info)
            for (const hint of [info.hint, ...(info.overloads ?? [])])
              push(at + (typed ? ' · signature · ' : ' · candidate · ') + signature(hint, files));
        }
      } else if (mode === 'members') {
        const { runLocalSource } = await import('./runtime/localRun');
        const probe = memberProbe(entry, position);
        const project = [{ ...inputs[0]!, source: probe.source }, ...inputs.slice(1)];
        const outcome = await runLocalSource(
          probe.language,
          probe.source,
          signal,
          { current: null },
          undefined,
          project
        );
        for (const member of observedMembers(probe, outcome)) push(at + ' · observed member · ' + member);
      } else if (mode === 'server') {
        const result = await inspectTools(tools!, position, signal, true);
        for (const link of result.links) push(at + ' · LSP → ' + location(files[link.index]!, link.offset));
        if (result.hover) push(at + ' · LSP · ' + result.hover);
      } else if (mode === 'types') {
        const result = await observeTools(tools!, position, signal);
        if (result.status !== 'done') throw Error(result.status);
        for (const sample of result.types)
          push(at + ' · observed ' + result.name + ' → ' + sample.name + ' × ' + sample.count);
        for (const member of result.hint?.members ?? [])
          push(at + ' · observed member · ' + result.name + '.' + member);
        if (result.truncated) push(at + ' · partial');
      } else {
        const result = await observeImports(tools!, signal);
        if (result.status !== 'done') throw Error(result.status);
        for (const item of result.rows) {
          const targets = item.targets.map(i => files[i]!.name);
          push(
            location(entry, item.from) +
              ' · observed import · ' +
              item.value +
              ' × ' +
              item.count +
              ' → ' +
              (targets.length === 1 ? targets[0] : targets.length ? 'ambiguous · ' + targets.join(', ') : 'unresolved')
          );
        }
        if (result.truncated) push(at + ' · partial');
      }
      signal.throwIfAborted();
      if (rows.length === start) push(at + ' · unresolved');
    }
    return rows;
  } finally {
    worker.dispose();
  }
}
