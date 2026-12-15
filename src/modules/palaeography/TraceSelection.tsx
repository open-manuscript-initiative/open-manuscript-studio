import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Feather } from 'lucide-react';
import { ManuscriptInkDialog } from '../../components/ManuscriptInkDialog';
import '../../components/image-editor.css';
import { vectorizeRasterPixels } from '../../services/rasterVectorization';
import type { RasterVectorizationRequest } from '../../services/rasterVectorizationProtocol';
import { saveExportBlob } from '../../services/exportFileDelivery';
import type { Box } from './model';
import type { Scan } from './recognition';
import type { Copy } from './copy';

type Detail = {
  source: { sourceBytes: Uint8Array; sourceMediaType: string };
  crop: Box;
};

// Reopen the original pixels for inspection. Corrections belong to this SVG
// export only and must not silently overwrite a previously approved example.
export function TraceSelection({ scan, box, contrast, c }: { scan: Scan; box: Box; contrast: number; c: Copy }) {
  const [detail, setDetail] = useState<Detail>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), [scan]);
  function close() {
    job.current?.abort(); job.current = null;
    setDetail(undefined); setPending(false); setError(undefined);
  }
  async function start() {
    const controller = new AbortController();
    job.current = controller; setPending(true); setError(undefined);
    try {
      const bytes = new Uint8Array(await scan.file.arrayBuffer());
      const { width, height } = scan.page;
      if (!controller.signal.aborted) setDetail({
        source: { sourceBytes: bytes, sourceMediaType: scan.file.type },
        crop: { x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height },
      });
    } catch (e) { if (!controller.signal.aborted) setError(e); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  async function save(request: RasterVectorizationRequest) {
    const signal = job.current?.signal;
    if (!signal || signal.aborted || pending) return;
    setPending(true); setError(undefined);
    try {
      // The image editor maps a region back to the full page. Use a viewport
      // local to the selected word instead. No page bitmap enters the export.
      const result = await vectorizeRasterPixels({ ...request, region: undefined,
        sourceWidth: box.width, sourceHeight: box.height }, { signal });
      const name = ['ink', scan.page.sha256.slice(0, 12), box.x, box.y, box.width, box.height].join('-') + '.svg';
      const output = await saveExportBlob(new Blob([result.svg], { type: 'image/svg+xml' }), name, () => signal.throwIfAborted());
      if (!signal.aborted && output.saved) close();
    } catch (e) { if (!signal.aborted) setError(e); }
    finally { if (!signal.aborted) setPending(false); }
  }
  return <>
    <button type="button" disabled={pending} onClick={() => void start()}><Feather size={15} />{c.trace}</button>
    {error && !detail ? <small role="alert">{c.failed}</small> : null}
    {detail && createPortal(<ManuscriptInkDialog session={detail.source} crop={detail.crop}
      locale={c.locale} standalone={{ outputLabel: c.svg, contrast }} pending={pending} replacing={false}
      error={error} onClose={close} onTrace={request => void save(request)} />, document.body)}
  </>;
}
