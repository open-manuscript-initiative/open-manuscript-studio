import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

// Read only text enclosed by the two site markers in the final PDF. The
// guest log is not authoritative. Reject broken pairs and never attribute
// running headers/footers to a call spanning a page break.
export async function renderedSamples(pdf: Blob, nonce: string, count: number, signal: AbortSignal) {
  if (typeof window !== 'undefined') {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  }
  const data = new Uint8Array(await pdf.arrayBuffer());
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  cancel.throwIfAborted();
  const task = pdfjs.getDocument({ data, disableWorkerRendering: true, stopAtErrors: true,
    enableXfa: false, disableFontFace: true, useWorkerFetch: false, useSystemFonts: false, useWasm: false });
  const dispose = () => { void task.destroy().catch(() => undefined); };
  cancel.addEventListener('abort', dispose, { once: true });
  const samples: [number, string][] = [];
  const skipped = new Set<number>();
  const prefix = 'OMI' + nonce;
  let budget = 250000, markers = 512;
  try {
    const doc = await task.promise;
    if (doc.numPages > 512) throw Error('pages');
    const permissions = await doc.getPermissions();
    if (permissions && !permissions.has(pdfjs.PermissionFlag.COPY)) throw Error('permissions');
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const reader = page.streamTextContent({ includeMarkedContent: true }).getReader();
      let active = -1, text = '';
      for (;;) {
        cancel.throwIfAborted();
        const chunk = await reader.read();
        if (chunk.done) break;
        for (const item of chunk.value.items) {
          if (--budget < 0) throw Error('text');
          if ('str' in item) {
            if (active >= 0 && text.length <= 1024) text += item.str + (item.hasEOL ? ' ' : '');
            continue;
          }
          if (item.type !== 'beginMarkedContent' || !item.tag?.startsWith(prefix)) continue;
          const match = /^([SE])(\d{1,2})$/.exec(item.tag.slice(prefix.length));
          if (!match || +match[2]! >= count || --markers < 0) throw Error('marker');
          const id = Number(match[2]);
          if (match[1] === 'S') {
            if (active !== -1) throw Error('overlap');
            active = id;
            text = '';
          } else {
            if (active !== id) skipped.add(id);
            if (active !== -1 && active !== id) throw Error('pair');
            const value = text.trim();
            if (!value || value.length > 512 || /[\\{}\p{Cc}\p{Cf}\uFFFD]/u.test(value)) skipped.add(id);
            else samples.push([id, value]);
            active = -1;
          }
        }
      }
      if (active >= 0) skipped.add(active);
      page.cleanup();
    }
    cancel.throwIfAborted();
    return samples.filter(([id]) => !skipped.has(id));
  } finally {
    cancel.removeEventListener('abort', dispose);
    if (!cancel.aborted) dispose();
  }
}
