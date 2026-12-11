import { verifyWorkstationCleanup } from '../../security/workstationCancellation.js';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPdfSubprocess } from '../../security/pdfSubprocess.js';
import { buildPdfWorkerEnvironment } from '../../security/pdfWorkerEnvironment.js';
import { MAX_PDF_BYTES, MAX_PAGES, MAX_PDF_IMPORT_LAYOUT_BYTES, reconstructPdfFromBboxLayout } from './pdfImportService.js';

export const MAX_WORKSTATION_IMPORT_RESULT_BYTES = 32 * 1024 * 1024;

/** The workstation never consults the server worker socket or creates a hosted job.
 * Reuse the same layout reconstruction as the hosted import instead of inventing
 * a lower-fidelity text-only algorithm.
 */
export async function executeWorkstationPdfImport(bytes: Buffer, fileName: string): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength < 5 || bytes.byteLength > MAX_PDF_BYTES ||
      bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid PDF import input.');
  const directory = await mkdtemp(join(tmpdir(), 'omi-workstation-pdf-import-'));
  const input = join(directory, 'source.pdf');
  const output = join(directory, 'layout.html');
  try {
    await writeFile(input, bytes, { mode: 0o600, flag: 'wx' });
    const run = (command: string, args: string[], timeoutMs: number) => runPdfSubprocess(command, args, {
      cwd: directory, timeoutMs, maxOutputChars: 16 * 1024,
      env: buildPdfWorkerEnvironment('poppler'),
    });
    const count = await run('qpdf', ['--show-npages', input], 30_000);
    const pageCount = Number(count.stdout.trim());
    if (count.exitCode !== 0 || !/^\d+$/.test(count.stdout.trim()) || !Number.isSafeInteger(pageCount) ||
        pageCount < 1 || pageCount > MAX_PAGES) throw new Error('Invalid PDF page count or page limit exceeded.');
    const extracted = await run('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', input, output], 120_000);
    if (extracted.exitCode !== 0 || (await stat(output)).size > MAX_PDF_IMPORT_LAYOUT_BYTES) {
      throw new Error('Local PDF layout extraction failed or exceeded its limit.');
    }
    const result = reconstructPdfFromBboxLayout(await readFile(output, 'utf8'), fileName, { expectedPageCount: pageCount });
    // The existing reconstruction is semantic and heuristic; it does not
    // recreate figures, exact tables, or original page geometry.
    result.warnings.unshift({ code: 'pdf-text-reconstruction-review', message: 'Review reconstructed text, reading order, notes and headings. Images, exact table structures and original page layout are not reconstructed.' });
    const json = Buffer.from(JSON.stringify({ result }), 'utf8');
    if (json.byteLength > MAX_WORKSTATION_IMPORT_RESULT_BYTES) throw new Error('PDF reconstruction exceeds the result limit.');
    return json;
  } finally {
    await verifyWorkstationCleanup(() => rm(directory!, { recursive: true, force: true }));
  }
}
