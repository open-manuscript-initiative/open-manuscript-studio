import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkedRename, validRename } from './project-lsp/rename.mjs';

function offset(source, point) {
  if (!Number.isSafeInteger(point?.line) || !Number.isSafeInteger(point.character) ||
      point.line < 0 || point.character < 0) throw RangeError();
  let start = 0;
  for (let i = 0; i < point.line; ++i) {
    start = source.indexOf('\n', start) + 1;
    if (!start) throw RangeError();
  }
  const end = source.indexOf('\n', start);
  if (start + point.character > (end < 0 ? source.length : end)) throw RangeError();
  return start + point.character;
}

function ranges(result, files) {
  if (result?.status !== 'done' || result.truncated !== false || !Array.isArray(result.references) ||
      !result.references.length || result.references.length > 128) throw RangeError();
  return result.references.map(({ index, position, end }) => {
    const source = files[index].source;
    return { index, from: offset(source, position), to: offset(source, end) };
  });
}

// Never modify the originals. Resolve the proposed project in a clean session
// and require the complete inverse set, including the selected declaration.
export async function planRename(job, root, resolve) {
  const { language, position, next, files } = job;
  const refused = { status: 'conflict' };
  if (!validRename(language, next) || !Number.isSafeInteger(position) || position < 0 ||
      position > files[0].source.length) return refused;
  const result = await resolve(job, root);
  if (result?.status === 'unsupported') return result;
  const edits = checkedRename(language, files, position, next, ranges(result, files));
  if (!edits) return refused;
  const updated = files.map(file => ({ ...file }));
  const expected = new Set();
  let origin, previous;
  for (const { index, from, to } of edits) {
    const file = updated[index];
    const start = from + file.source.length - files[index].source.length;
    const end = start + next.length;
    if (index === 0 && from <= position && position <= to) {
      origin = start + 1;
      previous = files[0].source.slice(from, to);
    }
    file.source = file.source.slice(0, start) + next + file.source.slice(start + to - from);
    expected.add([index, start, end].join(':'));
  }
  const temp = mkdtempSync(join(tmpdir(), 'omi-rename-'));
  try {
    const inverse = await resolve({ ...job, files: updated, position: origin, next: previous }, temp);
    for (const { index, from, to } of ranges(inverse, updated)) {
      if (!expected.delete([index, from, to].join(':'))) return refused;
    }
    if (expected.size) return refused;
    return { status: 'done', edits: edits.map(({ index, from, to }) => ({ index, from, to })) };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
