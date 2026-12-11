import { createPublicationStageDirectory, removePublicationStageDirectory } from '../security/workstationWorkspace.js';
import { open, readFile, stat, writeFile } from 'node:fs/promises';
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
  const output = join(directory, 'article.pdf');
  try {
    await writeFile(source, pdf, { mode: 0o600, flag: 'wx' });
    const run = (args: string[]) => runPdfSubprocess('qpdf', args, {
      cwd: directory, timeoutMs: 60_000, maxOutputChars: 16 * 1024,
      env: buildPdfWorkerEnvironment('poppler'),
    });
    const count = async (path: string) => {
      const result = await run(['--show-npages', path]);
      const value = result.stdout.trim();
      if (result.exitCode !== 0 || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Cannot verify PDF page count.');
      return Number(value);
    };
    const pageCount = await count(source);
    if (pageCount > MAX_ISSUE_PDF_PAGES || lastPage > pageCount) throw new Error('PDF range exceeds actual rendered issue.');
    const result = await run(['--empty', '--pages', source, `${firstPage}-${lastPage}`, '--', output]);
    if (result.exitCode !== 0 || await count(output) !== lastPage - firstPage + 1) throw new Error('PDF extraction failed.');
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
    const run = (args: string[]) => {
      workstationCancellationCheckpoint();
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) throw new Error('Local PDF batch deadline exceeded.');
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
    if (await count(source) !== pageCount) throw new Error('Local PDF batch source page count mismatch.');
    const outputs: { path: string; size: number; range: PdfRange }[] = [];
    let total = 0;
    for (const [index, range] of ranges.entries()) {
      const path = join(directory, 'article-' + index + '.pdf');
      const result = await run(['--empty', '--pages', source, `${range.firstPage}-${range.lastPage}`, '--', path]);
      if (result.exitCode !== 0 || await count(path) !== range.lastPage - range.firstPage + 1) {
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
