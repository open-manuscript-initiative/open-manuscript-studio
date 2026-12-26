import type { ChangeSet } from '@codemirror/state';
import type { LatexAsset, PdfPage, PdfRequest } from './latexAssets';
import { type LatexFile, type FileIssue, validateLatexFiles } from './latexFiles';
import { importLatexProject, importSource } from './latexSource';
import type { Projection } from './latexManuscript';
import type { Measured } from './latexObservation';

export type LatexInput = { files: LatexFile[]; main: string; assets: LatexAsset[]; single: boolean; sourceIds?: ReadonlyMap<string, string> };
export type LatexReview = {
  input: LatexInput;
  runtime: LatexInput & { used: string[] };
  data: ReturnType<typeof importSource>;
  dependencies: FileIssue[];
  pdfPages: PdfPage[];
  missingPages?: boolean;
  observations?: Measured[];
};

// CodeMirror counts each line break as one UTF-16 position. Walk the old
// physical source once, copying untouched ranges (including mixed EOLs) as-is.
export function editLatexText(raw: string, changes: ChangeSet) {
  const eol = raw.match(/\r\n?|\n/)?.[0] ?? '\n';
  const crlf = raw.includes('\r\n');
  let index = 0, pos = 0;
  const chunks: string[] = [];
  function append(text: string) {
    if (!text) return;
    // Deleting the text between a lone CR and LF must not merge two lines.
    if (chunks.at(-1)?.endsWith('\r') && text.startsWith('\n')) chunks.push('\n');
    chunks.push(text);
  }
  function advance(end: number) {
    if (!crlf) return index = end;
    while (pos < end) {
      if (raw[index] === '\r' && raw[index + 1] === '\n') index++;
      index++; pos++;
    }
    return index;
  }
  changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
    const start = index;
    append(raw.slice(start, advance(from)));
    append(inserted.sliceString(0, inserted.length, eol));
    advance(to);
  });
  append(raw.slice(index));
  return chunks.join('');
}

type LoadPages = (requests: PdfRequest[], assets: LatexAsset[], signal: AbortSignal) => Promise<PdfPage[]>;

// Every result belongs to one immutable input snapshot. Reuse an entire set
// of pages only for the same assets and requests, keeping the PDF budget intact.
export async function inspectLatexDraft(base: Projection, input: LatexInput, signal: AbortSignal,
  loadPages: LoadPages, previous?: LatexReview): Promise<LatexReview> {
  const { main, files, assets } = input;
  signal.throwIfAborted();
  if (input.single) {
    if (files.length !== 1 || files[0]!.name !== main || assets.length) throw Error('single');
    const source = files[0]!.source;
    validateLatexFiles([{ name: 'source.tex', source }]);
    return { input, runtime: { ...input, used: [main] }, data: importSource(base, source), dependencies: [], pdfPages: [] };
  }
  let data = importLatexProject(base, files, main, { assets, sourceIds: input.sourceIds });
  const requests = data.pdfRequests;
  let pdfPages: PdfPage[] = [];
  if (requests.length) {
    const cached = previous?.input.assets === assets && previous.pdfPages.length === requests.length &&
      requests.every(({ name, page }, i) => previous.pdfPages[i]!.name === name && previous.pdfPages[i]!.page === page);
    pdfPages = cached ? previous.pdfPages : await loadPages(requests, assets, signal);
    signal.throwIfAborted();
    if (pdfPages.length) data = importLatexProject(base, files, main, { assets, pdfPages, sourceIds: input.sourceIds });
  }
  return { input, data, runtime: { ...input, used: data.used }, dependencies: data.dependencies, pdfPages,
    missingPages: requests.length !== pdfPages.length };
}
