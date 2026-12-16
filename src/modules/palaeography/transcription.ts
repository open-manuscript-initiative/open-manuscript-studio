import { stripCoverage } from './lineStraightening';
import { sourceLabel } from './pdfPage';
import { MAX_LINES, MAX_LINE_LENGTH, type Box, type PageInfo, type Project, type TranscriptLine } from './model';

export function withTranscript(project: Project, page: PageInfo, lines: TranscriptLine[]): Project {
  const minimum = lines.some(r => r.parts) ? 7 : lines.some(r => r.strip) ? 6 : 3;
  return { ...project, version: project.version < minimum ? minimum : project.version, pages: project.pages.map(p => p.sha256 === page.sha256 ? { ...p, lines } : p) };
}

// Preserve gaps in the diplomatic transcript. A gap must not expose draft text.
export function transcriptText(project: Project) {
  return project.pages.filter(p => p.lines?.some(line => line.verified))
    .map(p => [sourceLabel(p), ...p.lines!.map(line => line.verified ? line.text : '')].join('\n')).join('\n\n');
}

export function transcriptExcerpts(project: Project) {
  return project.pages.flatMap(page => (page.lines ?? []).flatMap((line, i) => {
    if (!line.verified) return [];
    const { x, y, width, height } = line.box;
    const label = sourceLabel(page) + ' · ' + (i + 1) + ' · ' + line.hand;
    return [{ id: 'line:' + page.sha256 + ':' + line.id, text: line.text, label,
      source: label + ' · xywh=' + [x, y, width, height].join(',') }];
  }));
}

export function sameBox(a: Box, b: Box) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Parsing a saved project may reorder object keys. Compare the transcript
// fields and reading order rather than the serialized property sequence.
export function sameTranscript(a: TranscriptLine[], b: TranscriptLine[]) {
  return a.length === b.length && a.every((r, i) => {
    const other = b[i];
    return r.id === other.id && r.hand === other.hand && r.text === other.text &&
      r.verified === other.verified && sameBox(r.box, other.box) &&
      (r.parts && other.parts ? r.parts.rotation === other.parts.rotation && r.parts.mode === other.parts.mode &&
        r.parts.cuts.length === other.parts.cuts.length && r.parts.cuts.every((x, j) => x === other.parts!.cuts[j]) :
        r.parts === other.parts) &&
      (r.strip && other.strip ? r.strip.rotation === other.strip.rotation && r.strip.height === other.strip.height &&
        r.strip.tops.every((top, index) => top === other.strip!.tops[index]) : r.strip === other.strip);
  });
}

function intersection(a: Box, b: Box) {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, x) * Math.max(0, y);
}

export function lineReadings(project: Project, page: PageInfo, line: TranscriptLine) {
  return project.readings.filter(r => r.status === 'verified' && r.page === page.sha256 && r.hand === line.hand.trim() &&
    intersection(r.box, line.box) >= .7 * r.box.width * r.box.height &&
    (!line.strip || stripCoverage(r.box, line.box, line.strip, page.rotation ?? 0) >= .7)).sort((a, b) => a.box.x - b.box.x);
}

export function rowTaken(lines: TranscriptLine[], box: Box) {
  return lines.some(({ box: old }) => intersection(box, old) >= .5 * Math.min(old.width * old.height, box.width * box.height));
}

// Insert missing rows in a column without interleaving it with another column
// or changing the relative order of any existing, manually arranged lines.
export function insertRows(lines: TranscriptLine[], boxes: Box[], hand: string, makeId: () => string) {
  const next = [...lines];
  let first = '', minimum = 0;
  for (const box of boxes) {
    if (next.length >= MAX_LINES) break;
    if (rowTaken(lines, box)) continue;
    const line = { id: makeId(), box, hand, text: '', verified: false };
    if (!first) first = line.id;
    let at = next.length;
    for (let i = 0; i < next.length; i++) {
      const other = next[i].box;
      const overlap = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
      if (overlap < .5 * Math.min(box.width, other.width)) continue;
      if (other.y > box.y) { at = i; break; }
      at = i + 1;
    }
    // A short, indented row can have little horizontal overlap with its
    // neighbours. Keep the top-to-bottom order within this detection pass.
    at = Math.max(at, minimum);
    next.splice(at, 0, line);
    minimum = at + 1;
  }
  return { next, first };
}

export function mergeRows(a: TranscriptLine, b: TranscriptLine): TranscriptLine | undefined {
  const x = Math.min(a.box.x, b.box.x), y = Math.min(a.box.y, b.box.y);
  const width = Math.max(a.box.x + a.box.width, b.box.x + b.box.width) - x;
  const height = Math.max(a.box.y + a.box.height, b.box.y + b.box.height) - y;
  const text = [a.text, b.text].filter(Boolean).join(' ');
  if (a.hand.trim() !== b.hand.trim() || text.length > MAX_LINE_LENGTH) return;
  return { ...a, strip: undefined, parts: undefined, box: { x, y, width, height }, text, verified: false };
}

export function splitRow(line: TranscriptLine, id: string): TranscriptLine[] {
  const { box } = line;
  if (box.height < 2) return [line];
  const height = Math.floor(box.height / 2);
  // There is no reliable mapping from an arbitrary text offset to a scan
  // coordinate. Keep all existing text with the first half for correction.
  return [{ ...line, strip: undefined, parts: undefined, box: { ...box, height }, verified: false },
    { ...line, strip: undefined, parts: undefined, id, box: { ...box, y: box.y + height, height: box.height - height }, text: '', verified: false }];
}
