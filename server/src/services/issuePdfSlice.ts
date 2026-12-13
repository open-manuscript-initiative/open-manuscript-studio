import { createPublicationStageDirectory, removePublicationStageDirectory } from '../security/workstationWorkspace.js';
import { open, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { workstationCancellationCheckpoint } from '../security/workstationCancellation.js';
import { join } from 'node:path';
import { runPdfSubprocess } from '../security/pdfSubprocess.js';
import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';

export const MAX_ISSUE_PDF_BYTES = 96 * 1024 * 1024;
export const MAX_ISSUE_PDF_PAGES = 2000;

function assertIssuePdfSliceInput(pdf: Uint8Array, firstPage: number, lastPage: number): void {
  if (!Number.isSafeInteger(firstPage) || !Number.isSafeInteger(lastPage) ||
      firstPage < 1 || lastPage < firstPage || lastPage > MAX_ISSUE_PDF_PAGES ||
      pdf.byteLength < 5 || pdf.byteLength > MAX_ISSUE_PDF_BYTES ||
      Buffer.from(pdf.subarray(0, 5)).toString('ascii') !== '%PDF-') throw new Error('Invalid PDF page range or input.');
}

export function encodeIssuePdfSlice(pdf: Uint8Array, firstPage: number, lastPage: number): Buffer {
  assertIssuePdfSliceInput(pdf, firstPage, lastPage);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(firstPage, 0);
  header.writeUInt32BE(lastPage, 4);
  return Buffer.concat([header, pdf]);
}

export function decodeIssuePdfSlice(input: Buffer): { firstPage: number; lastPage: number; pdf: Buffer } {
  if (input.length < 13) throw new Error('Invalid PDF slice request.');
  const firstPage = input.readUInt32BE(0), lastPage = input.readUInt32BE(4), pdf = input.subarray(8);
  assertIssuePdfSliceInput(pdf, firstPage, lastPage);
  return { firstPage, lastPage, pdf };
}

// Include destination inspection and relinking in the original extraction budget.
function sliceTools(directory: string, deadline: number) {
  const run = (args: string[]) => {
    workstationCancellationCheckpoint();
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) throw new Error('PDF extraction deadline exceeded.');
    return runPdfSubprocess('qpdf', args, {
      cwd: directory, timeoutMs: Math.min(60_000, remaining), maxOutputChars: 16 * 1024,
      env: buildPdfWorkerEnvironment('poppler'),
    });
  };
  const count = async (path: string) => {
    const result = await run(['--show-npages', path]);
    const value = result.stdout.trim();
    if (result.exitCode !== 0 || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new Error('Cannot verify PDF page count.');
    }
    return Number(value);
  };
  return { run, count };
}

type SliceRunner = ReturnType<typeof sliceTools>['run'];
type PdfDictionary = Record<string, unknown>;
type PdfIndex = { objects: Record<string, { value?: unknown }>; pages: string[] };
type Destination = { page: number; coordinates: (number | null)[] };
const isDictionary = (value: unknown): value is PdfDictionary =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,9} \d{1,5} R$/.test(value);

function resolveValue(index: PdfIndex, value: unknown): unknown {
  return isReference(value) ? index.objects['obj:' + value]?.value : value;
}

// Ask qpdf for object metadata only. In particular, never decode an image,
// content stream or attachment into the Node heap. The metadata file lives
// in the private job directory and is reused across the entire batch.
async function pdfIndex(run: SliceRunner, path: string, metadata: string,
    pages: number, object?: string): Promise<PdfIndex> {
  const args = [path, '--json=2', '--json-key=qpdf', '--json-stream-data=none', '--decode-level=none'];
  if (pages) args.push('--json-key=pages');
  if (object === 'trailer') args.push('--json-object=trailer');
  else if (object) {
    if (!isReference(object)) throw new Error('Invalid PDF reference.');
    args.push('--json-object=' + object.slice(0, -2).replace(' ', ','));
  }
  const result = await run([...args, metadata]);
  if (result.exitCode !== 0 || (await stat(metadata)).size > 8 * 1024 * 1024) {
    throw new Error('Cannot inspect PDF destinations within the metadata limit.');
  }
  workstationCancellationCheckpoint();
  const raw = await readFile(metadata, 'utf8');
  let data: { qpdf?: unknown[]; pages?: { object?: unknown }[] };
  try { data = JSON.parse(raw); }
  catch { throw new Error('Invalid PDF destination metadata.'); }
  const objects = data?.qpdf?.[1];
  const refs = (data?.pages ?? []).map(page => page.object);
  if (!isDictionary(objects) || refs.length !== pages || !refs.every(isReference) ||
      new Set(refs).size !== pages) throw new Error('Invalid PDF destination index.');
  return { objects: objects as PdfIndex['objects'], pages: refs };
}

function rootReference(index: PdfIndex): string {
  const trailer = index.objects.trailer?.value;
  if (!isDictionary(trailer) || !isReference(trailer['/Root'])) throw new Error('Invalid PDF catalog.');
  return trailer['/Root'];
}

// Chromium stores footnote targets in the document catalog. Index them once
// by physical page, never by printed page number or the source object number.
async function issueDestinations(run: SliceRunner, source: string, directory: string, count: number) {
  const metadata = join(directory, 'index.json');
  const index = await pdfIndex(run, source, metadata, count, 'trailer');
  const root = rootReference(index);
  const catalog = resolveValue(await pdfIndex(run, source, metadata, 0, root), root);
  if (!isDictionary(catalog)) throw new Error('Invalid PDF catalog.');
  const ref = catalog['/Dests'];
  const values = isReference(ref) ? resolveValue(await pdfIndex(run, source, metadata, 0, ref), ref) : ref;
  const destinations = new Map<string, Destination>();
  if (!isDictionary(values)) return destinations;
  const pages = new Map(index.pages.map((key, i) => [key, i + 1]));
  for (const [name, value] of Object.entries(values)) {
    if (!/^\/[A-Za-z0-9_.:+~-]+$/.test(name) || !Array.isArray(value) || value.length !== 5 ||
        value[1] !== '/XYZ' || !isReference(value[0])) continue;
    const page = pages.get(value[0]);
    const coordinates = value.slice(2);
    if (page && coordinates.every(n => n === null || Number.isFinite(n))) destinations.set(name, { page, coordinates });
  }
  return destinations;
}

// Keep --empty isolation. Only references actually used by links in the
// selected pages may bring an in-range target into the clean catalog.
async function extractArticle(run: SliceRunner, source: string, directory: string, path: string,
    range: PdfRange, destinations: Map<string, Destination>, remaining: number): Promise<string> {
  const { firstPage, lastPage } = range;
  const result = await run(['--empty', '--pages', source, firstPage + '-' + lastPage, '--', path]);
  if (result.exitCode !== 0 || (await stat(path)).size > remaining) throw new Error('PDF extraction failed.');
  if (!destinations.size) return path;
  const index = await pdfIndex(run, path, join(directory, 'index.json'), lastPage - firstPage + 1);
  const targets: PdfDictionary = {};
  const scanned = new Set<unknown[]>();
  for (const ref of index.pages) {
    const page = resolveValue(index, ref);
    if (!isDictionary(page)) throw new Error('Invalid extracted PDF page.');
    const annotations = resolveValue(index, page['/Annots']);
    if (!Array.isArray(annotations) || scanned.has(annotations)) continue;
    scanned.add(annotations);
    for (const item of annotations) {
      const link = resolveValue(index, item);
      if (!isDictionary(link) || link['/Subtype'] !== '/Link' || typeof link['/Dest'] !== 'string') continue;
      const name = link['/Dest'];
      const target = destinations.get(name);
      if (!target || target.page < firstPage || target.page > lastPage) continue;
      targets[name] = [index.pages[target.page - firstPage], '/XYZ', ...target.coordinates];
    }
  }
  if (!Object.keys(targets).length) return path;
  const root = rootReference(index);
  const catalog = resolveValue(index, root);
  if (!isDictionary(catalog) || !isReference(catalog['/Pages'])) throw new Error('Invalid extracted PDF catalog.');
  const value = { '/Type': '/Catalog', '/Pages': catalog['/Pages'], '/Dests': targets };
  const patch = join(directory, 'destinations.json');
  await writeFile(patch, JSON.stringify({ qpdf: [{ jsonversion: 2 }, { ['obj:' + root]: { value } }] }), { mode: 0o600 });
  const output = path + '.linked.pdf';
  if ((await run([path, '--update-from-json=' + patch, output])).exitCode !== 0) {
    throw new Error('Cannot restore article link destinations.');
  }
  await unlink(path);
  return output;
}

/** Called only inside the sandbox worker. Physical pages are copied, never reflowed. */
export async function executeIssuePdfSlice(input: Buffer): Promise<Buffer> {
  const { firstPage, lastPage, pdf } = decodeIssuePdfSlice(input);
  return executeIssuePdfSliceRange(pdf, firstPage, lastPage);
}

/** Direct local invocation: use the already admitted immutable request buffer.
 * Do not allocate a second complete PDF merely to encode an IPC envelope.
 * The hosted Unix socket worker retains its existing binary protocol.
 */
export async function executeIssuePdfSliceRange(pdf: Buffer, firstPage: number, lastPage: number): Promise<Buffer> {
  assertIssuePdfSliceInput(pdf, firstPage, lastPage);
  const directory = await createPublicationStageDirectory('omi-issue-slice-');
  const source = join(directory, 'issue.pdf');
  const deadline = performance.now() + 180_000;
  try {
    await writeFile(source, pdf, { mode: 0o600, flag: 'wx' });
    const { run, count } = sliceTools(directory, deadline);
    const pageCount = await count(source);
    if (pageCount > MAX_ISSUE_PDF_PAGES || lastPage > pageCount) throw new Error('PDF range exceeds actual rendered issue.');
    const destinations = await issueDestinations(run, source, directory, pageCount);
    const output = await extractArticle(run, source, directory, join(directory, 'article.pdf'),
      { firstPage, lastPage }, destinations, MAX_ISSUE_PDF_BYTES);
    if (await count(output) !== lastPage - firstPage + 1) throw new Error('PDF extraction failed.');
    const info = await stat(output);
    if (!info.isFile() || info.size < 5 || info.size > MAX_ISSUE_PDF_BYTES) throw new Error('Invalid extracted PDF size.');
    const bytes = await readFile(output);
    if (bytes.length > MAX_ISSUE_PDF_BYTES || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid extracted PDF.');
    return bytes;
  } finally {
    await removePublicationStageDirectory(directory);
  }
}


export const MAX_ISSUE_BATCH_RANGES = 8;
export const MAX_ISSUE_BATCH_RESPONSE_BYTES = MAX_ISSUE_PDF_BYTES + 48 + MAX_ISSUE_BATCH_RANGES * 44;
export const ISSUE_BATCH_MEDIA_TYPE = 'application/vnd.omi.issue-pdf-slices';
type PdfRange = { firstPage: number; lastPage: number };

export function parseIssueBatchRanges(query: URLSearchParams): {
  ranges: PdfRange[]; parentSha256: string; pageCount: number;
} {
  const keys = [...query.keys()];
  const encoded = query.get('ranges') ?? '';
  const parentSha256 = query.get('sha256') ?? '';
  const pages = query.get('pageCount') ?? '';
  if (keys.length !== 3 || new Set(keys).size !== 3 || encoded.length > 80 ||
      !/^[0-9a-f]{64}$/.test(parentSha256) || !/^[1-9][0-9]{0,3}$/.test(pages)) {
    throw new Error('Invalid local PDF batch metadata.');
  }
  const pageCount = Number(pages);
  const items = encoded.split(',');
  if (pageCount > MAX_ISSUE_PDF_PAGES || items.length < 2 || items.length > MAX_ISSUE_BATCH_RANGES) {
    throw new Error('Invalid local PDF batch range count.');
  }
  let previous = 0;
  const ranges = items.map(item => {
    const match = /^([1-9][0-9]{0,3})-([1-9][0-9]{0,3})$/.exec(item);
    if (!match) throw new Error('Invalid local PDF batch range.');
    const firstPage = Number(match[1]), lastPage = Number(match[2]);
    if (firstPage <= previous || lastPage < firstPage || lastPage > pageCount) {
      throw new Error('Local PDF batch ranges must be ordered, exclusive and within the issue.');
    }
    previous = lastPage;
    return { firstPage, lastPage };
  });
  return { ranges, parentSha256, pageCount };
}

/** One admitted local operation; no retained source, arbitrary file paths,
 * or partial responses. Fixed binary manifest followed by exact PDF bytes.
 * Count the parent once; verify every slice and bound cumulative output.
 */
export async function executeIssuePdfSliceBatch(pdf: Buffer, query: URLSearchParams,
    canAllocate: (bytes: number) => boolean): Promise<Buffer> {
  const { ranges, parentSha256, pageCount } = parseIssueBatchRanges(query);
  assertIssuePdfSliceInput(pdf, 1, pageCount);
  if (createHash('sha256').update(pdf).digest('hex') !== parentSha256) {
    throw new Error('Local PDF batch source digest mismatch.');
  }
  const directory = await createPublicationStageDirectory('omi-issue-batch-');
  const source = join(directory, 'issue.pdf');
  const deadline = performance.now() + 180_000;
  try {
    await writeFile(source, pdf, { mode: 0o600, flag: 'wx' });
    const { run, count } = sliceTools(directory, deadline);
    if (await count(source) !== pageCount) throw new Error('Local PDF batch source page count mismatch.');
    const destinations = await issueDestinations(run, source, directory, pageCount);
    const outputs: { path: string; size: number; range: PdfRange }[] = [];
    let total = 0;
    for (const [index, range] of ranges.entries()) {
      const path = await extractArticle(run, source, directory, join(directory, 'article-' + index + '.pdf'),
        range, destinations, MAX_ISSUE_PDF_BYTES - total);
      if (await count(path) !== range.lastPage - range.firstPage + 1) {
        throw new Error('Local PDF batch extraction failed.');
      }
      const info = await stat(path);
      if (!info.isFile() || info.size < 5 || info.size > MAX_ISSUE_PDF_BYTES - total) {
        throw new Error('Local PDF batch output limit exceeded.');
      }
      total += info.size;
      outputs.push({ path, size: info.size, range });
    }
    workstationCancellationCheckpoint();
    const headerSize = 48 + outputs.length * 44;
    if (!canAllocate(headerSize + total)) throw new Error('Local PDF batch output memory unavailable.');
    const response = Buffer.alloc(headerSize + total);
    response.write('OMISLICE', 0, 'ascii');
    response.writeUInt32BE(outputs.length, 8);
    response.writeUInt32BE(pageCount, 12);
    Buffer.from(parentSha256, 'hex').copy(response, 16);
    let offset = headerSize;
    for (const [index, output] of outputs.entries()) {
      workstationCancellationCheckpoint();
      if (performance.now() >= deadline) throw new Error('Local PDF batch deadline exceeded.');
      const entry = 48 + index * 44;
      response.writeUInt32BE(output.range.firstPage, entry);
      response.writeUInt32BE(output.range.lastPage, entry + 4);
      response.writeUInt32BE(output.size, entry + 8);
      const file = await open(output.path, 'r');
      try {
        if ((await file.stat()).size !== output.size) throw new Error('Local PDF batch output changed.');
        let read = 0;
        while (read < output.size) {
          workstationCancellationCheckpoint();
          const result = await file.read(response, offset + read, output.size - read, read);
          if (!result.bytesRead) throw new Error('Incomplete local PDF batch output.');
          read += result.bytesRead;
        }
        if ((await file.stat()).size !== output.size) throw new Error('Local PDF batch output changed.');
      } finally { await file.close(); }
      const bytes = response.subarray(offset, offset + output.size);
      if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid local PDF batch output.');
      createHash('sha256').update(bytes).digest().copy(response, entry + 12);
      offset += output.size;
    }
    return response;
  } finally { await removePublicationStageDirectory(directory); }
}


export const MAX_ISSUE_PAGE_TEXT_BYTES = 16 * 1024 * 1024;

/** Poppler emits a form feed after every physical page, including blank ones. */
export function parseIssuePageText(text: string, expectedPages: number): string[] {
  if (!Number.isSafeInteger(expectedPages) || expectedPages < 1 || expectedPages > MAX_ISSUE_PDF_PAGES) throw new Error('Invalid issue page count.');
  const pages = text.split('\f');
  if (pages.length !== expectedPages + 1 || pages[pages.length - 1]!.trim()) throw new Error('PDF text does not match physical page count.');
  pages.pop();
  return pages;
}

/** Extract page evidence only inside the isolated worker; never infer page numbers from text. */
export async function executeIssuePdfPageText(pdf: Buffer): Promise<Buffer> {
  if (pdf.length < 5 || pdf.length > MAX_ISSUE_PDF_BYTES || pdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid issue PDF.');
  const directory = await createPublicationStageDirectory('omi-issue-pages-');
  const source = join(directory, 'issue.pdf');
  const output = join(directory, 'pages.txt');
  try {
    await writeFile(source, pdf, { mode: 0o600, flag: 'wx' });
    const run = (command: string, args: string[]) => runPdfSubprocess(command, args, {
      cwd: directory, timeoutMs: 60_000, maxOutputChars: 16 * 1024,
      env: buildPdfWorkerEnvironment('poppler'),
    });
    const count = await run('qpdf', ['--show-npages', source]);
    if (count.exitCode !== 0 || !/^\d+$/.test(count.stdout.trim())) throw new Error('PDF page count unavailable.');
    const pageCount = Number(count.stdout.trim());
    if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > MAX_ISSUE_PDF_PAGES) throw new Error('PDF page count exceeds limit.');
    const result = await run('pdftotext', ['-enc', 'UTF-8', '-layout', source, output]);
    if (result.exitCode !== 0 || (await stat(output)).size > MAX_ISSUE_PAGE_TEXT_BYTES) throw new Error('PDF page text unavailable or too large.');
    const pages = parseIssuePageText(await readFile(output, 'utf8'), pageCount);
    const json = Buffer.from(JSON.stringify({ pageCount, pages }), 'utf8');
    if (json.length > MAX_ISSUE_PAGE_TEXT_BYTES) throw new Error('PDF page evidence exceeds limit.');
    return json;
  } finally {
    await removePublicationStageDirectory(directory);
  }
}
