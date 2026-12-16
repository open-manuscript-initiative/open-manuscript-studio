import { z } from 'zod';
import { PDF_MAX_PAGES, pdfPageId, sourceLabel } from './pdfPage';

export const PROJECT_LIMIT = 3 * 1024 * 1024;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const span = z.number().int().positive().max(40_000_000);
const boxSchema = z.strictObject({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative(), width: span, height: span });
const sampleSchema = z.strictObject({
  width: z.number().int().min(2).max(1600), height: z.number().int().min(2).max(1600),
  cells: z.string().regex(/^[a-f0-9]{128}$/).refine(value => /[1-9a-f]/.test(value)),
});
const id = z.string().regex(/^[\w-]{1,100}$/);
export const specimenKinds = ['letter', 'ligature', 'abbreviation', 'word', 'group', 'sign'] as const;
export type SpecimenKind = typeof specimenKinds[number];
const classification = {
  kind: z.enum(specimenKinds).optional(),
  variant: z.string().trim().min(1).max(80).optional(),
};
export const MAX_LINES = 250;
export const MAX_PROJECT_LINES = 5000;
export const MAX_LINE_LENGTH = 4000;
export const MAX_PARTS = 128;
export const MAX_READINGS = 3000;
const rotationSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
const partsSchema = z.strictObject({
  rotation: rotationSchema, mode: z.enum(['word', 'group']), cuts: z.array(span).max(MAX_PARTS - 1),
});
export type LineParts = z.infer<typeof partsSchema>;
const stripSchema = z.strictObject({
  rotation: rotationSchema,
  tops: z.array(z.number().int().nonnegative().max(40_000_000)).length(9),
  height: span,
}).refine(strip => Math.min(...strip.tops) === 0);
export type LineStrip = z.infer<typeof stripSchema>;
const lineSchema = z.strictObject({
  id, box: boxSchema, strip: stripSchema.optional(), parts: partsSchema.optional(), hand: z.string().trim().min(1).max(120),
  text: z.string().max(MAX_LINE_LENGTH).regex(/^[^\r\n\u2028\u2029]*$/), verified: z.boolean(),
}).refine(({ parts, strip, box }) => !parts || ((!strip || parts.rotation === strip.rotation) &&
  parts.cuts.every((x, i) => x > (parts.cuts[i - 1] ?? 0) && x < (parts.rotation % 180 ? box.height : box.width))))
  .refine(line => (!line.verified || !!line.text.trim()) && (!line.strip ||
  line.strip.height + Math.max(...line.strip.tops) ===
    (line.strip.rotation === 90 || line.strip.rotation === 270 ? line.box.width : line.box.height)));
export type TranscriptLine = z.infer<typeof lineSchema>;
const pdfPageNumber = z.number().int().positive().max(PDF_MAX_PAGES);
const pdfSchema = z.strictObject({ sha256: hash, number: pdfPageNumber, count: pdfPageNumber })
  .refine(ref => ref.number <= ref.count);
const pageSchema = z.strictObject({
  sha256: hash, name: z.string().trim().min(1).max(512), source: z.string().trim().min(1).max(1000),
  pdf: pdfSchema.optional(),
  // Clockwise correction after the file's own EXIF or PDF orientation.
  // Dimensions and saved boxes always refer to the uncorrected source.
  rotation: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
  width: span, height: span, lines: z.array(lineSchema).max(MAX_LINES).optional(),
}).refine(p => p.width * p.height <= 40_000_000 &&
  (!p.pdf || p.sha256 === pdfPageId(p.pdf)) &&
  (!p.lines || (new Set(p.lines.map(line => line.id)).size === p.lines.length && p.lines.every(line => inside(line.box, p)))));
const readingSchema = z.strictObject({
  id, page: hash, hand: z.string().trim().min(1).max(120), box: boxSchema,
  ...classification,
  literal: z.string().trim().max(2000), expanded: z.string().trim().max(2000),
  modern: z.string().trim().max(2000), alternative: z.string().trim().max(2000), note: z.string().trim().max(4000),
  status: z.enum(['verified', 'uncertain', 'rejected']),
  sample: sampleSchema.optional(),
  // Snapshot the proposed reading. Changing a key later must not rewrite earlier decisions.
  proposal: z.strictObject({ key: id, text: z.string().trim().min(1).max(2000),
    similarity: z.number().int().min(0).max(100), ...classification }).optional(),
  updated: z.iso.datetime(),
}).refine(r => (r.status === 'verified' ? !!r.literal && !!r.sample :
  !r.sample && (r.status === 'uncertain' ? !!(r.literal || r.alternative || r.note) : !!r.proposal && !r.literal)));
const projectSchema = z.strictObject({
  format: z.literal('omi-palaeography'), version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]),
  pages: z.array(pageSchema).max(200), readings: z.array(readingSchema).max(MAX_READINGS),
}).refine(project => {
  const pages = new Map(project.pages.map(page => [page.sha256, page]));
  if (pages.size !== project.pages.length || new Set(project.readings.map(r => r.id)).size !== project.readings.length) return false;
  const documents = new Map<string, number>();
  for (const { pdf } of project.pages) if (pdf) {
    if (project.version < 4 || (documents.get(pdf.sha256) ?? pdf.count) !== pdf.count) return false;
    documents.set(pdf.sha256, pdf.count);
  }
  if (project.version < 7 && (project.pages.some(p => p.lines?.some(line => line.parts)) ||
    project.readings.some(r => r.kind === 'group' || r.proposal?.kind === 'group'))) return false;
  if (project.version < 6 && project.pages.some(p => p.lines?.some(line => line.strip))) return false;
  if (project.version < 5 && project.pages.some(p => p.rotation !== undefined)) return false;
  if (project.version < 3 && project.pages.some(p => p.lines !== undefined)) return false;
  if (project.pages.reduce((total, p) => total + (p.lines?.length ?? 0), 0) > MAX_PROJECT_LINES) return false;
  return project.readings.every(r => {
    if (project.version === 1 && (r.kind || r.variant || r.proposal?.kind || r.proposal?.variant)) return false;
    const page = pages.get(r.page);
    return page && inside(r.box, page) && r.proposal?.key !== r.id;
  });
});

export type PageInfo = z.infer<typeof pageSchema>;
export type Reading = z.infer<typeof readingSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Box = z.infer<typeof boxSchema>;
export type Sample = z.infer<typeof sampleSchema>;
export type Size = { width: number; height: number };
export function emptyProject(): Project { return { format: 'omi-palaeography', version: 2, pages: [], readings: [] }; }
export function parseProject(json: string): Project {
  if (json.length > PROJECT_LIMIT || new TextEncoder().encode(json).length > PROJECT_LIMIT) throw new RangeError('Project too large.');
  // An old reading can be a word, a letter or a sign. Leave its kind unset
  // until a researcher classifies it. Opening a project never writes storage.
  const project = projectSchema.parse(JSON.parse(json));
  return project.version === 1 ? { ...project, version: 2 } : project;
}
export function inside(b: Box, size: Size) {
  return [b.x, b.y, b.width, b.height].every(Number.isSafeInteger) && b.x >= 0 && b.y >= 0 &&
    b.width > 0 && b.height > 0 && b.x + b.width <= size.width && b.y + b.height <= size.height;
}
export function mapBox(b: Box, from: Size, to: Size): Box {
  const x = Math.min(to.width - 1, Math.round(b.x * to.width / from.width));
  const y = Math.min(to.height - 1, Math.round(b.y * to.height / from.height));
  return { x, y, width: Math.max(1, Math.round((b.x + b.width) * to.width / from.width) - x),
    height: Math.max(1, Math.round((b.y + b.height) * to.height / from.height) - y) };
}
export function location(r: Reading, page: PageInfo) {
  const { x, y, width, height } = r.box;
  return sourceLabel(page) + ' · ' + r.hand + ' · xywh=' + [x, y, width, height].join(',');
}
export function reviewedExcerpts(project: Project) {
  const pages = new Map(project.pages.map(p => [p.sha256, p]));
  return project.readings.filter(r => r.status === 'verified').map(r => ({
    id: r.id, label: r.hand + ' · ' + r.literal.slice(0, 60), text: r.literal, source: location(r, pages.get(r.page)!),
  }));
}
export function confirmedKeys(project: Project, hand: string) {
  return project.readings.filter(r => r.hand === hand && r.status === 'verified' && r.sample);
}
export function searchExamples(project: Project, key: Reading) {
  if (key.status !== 'verified' || !key.sample) return [];
  return [key.sample, ...confirmedKeys(project, key.hand)
    .filter(r => r.id !== key.id && r.literal === key.literal && r.kind === key.kind && r.variant === key.variant)
    .slice(-2).map(r => r.sample!)];
}
export function exclusions(project: Project, page: PageInfo, key: Reading) {
  // A verified word may contain a letter or ligature that still needs study.
  return project.readings.filter(r => r.page === page.sha256 && (r.status !== 'rejected'
    ? r.kind === key.kind
    : r.hand === key.hand && r.proposal?.text === key.literal && r.proposal.kind === key.kind &&
      r.proposal.variant === key.variant)).map(r => r.box);
}

/** Imports add sources and decisions. Never silently replace a different
 * reading with the same id, or attach a key to another version of a scan. */
export function combineProject(current: Project, incoming: Project): Project {
  const pages = new Map(current.pages.map(p => [p.sha256, p]));
  const readings = new Map(current.readings.map(r => [r.id, r]));
  for (const page of incoming.pages) {
    const known = pages.get(page.sha256);
    if (known && (known.width !== page.width || known.height !== page.height || known.source !== page.source ||
      known.pdf?.count !== page.pdf?.count || known.rotation !== page.rotation))
      throw new Error('Different source metadata');
    // A folio owns an ordered transcript. Never concatenate two orderings or
    // silently replace a corrected draft when importing a second copy.
    if (known?.lines?.length && page.lines?.length && JSON.stringify(known.lines) !== JSON.stringify(page.lines))
      throw new Error('Conflicting transcripts');
    if (!known || (!known.lines?.length && page.lines?.length)) pages.set(page.sha256, page);
  }
  for (const reading of incoming.readings) {
    const known = readings.get(reading.id);
    if (known && JSON.stringify(known) !== JSON.stringify(reading)) throw new Error('Conflicting reading');
    readings.set(reading.id, reading);
  }
  return parseProject(JSON.stringify({ ...current, version: Math.max(current.version, incoming.version), pages: [...pages.values()], readings: [...readings.values()] }));
}
