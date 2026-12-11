import type { PublicationProcessorSession } from './publicationProcessor';
import type { VivliostylePdfRenderResult } from './vivliostylePdfApi';

// One opt-in, panel-owned artifact. Bound retained source by UTF-16 code
// units (at most 8 MiB of code units), not by an additional encoded copy.
export const LOCAL_RENDER_REUSE_MAX_SOURCE_CHARS = 4 * 1024 * 1024;
export const LOCAL_RENDER_REUSE_MAX_PDF_BYTES = 32 * 1024 * 1024;
export const LOCAL_RENDER_REUSE_TTL_MS = 120_000;

interface ReuseRequest {
  readonly enabled: boolean;
  readonly source: object;
  readonly html: string;
  readonly fileName: string;
  readonly processor: PublicationProcessorSession;
  assertCurrent(): void;
}

interface Entry {
  source: object;
  html: string;
  fileName: string;
  scope: object;
  artifact: Readonly<VivliostylePdfRenderResult>;
  createdAt: number;
  createdMonotonic: number;
}

/**
 * Reuse the exact already-rendered artifact, not a purported equivalent
 * layout. No persistent cache, credentials, shared-server reuse, in-flight
 * coalescing or cross-document lookup. A hit makes no processing request.
 * It cannot establish that installed fonts or tools are unchanged.
 */
export class LocalPdfRenderReuse {
  private entry: Entry | undefined;
  private generation = 0;
  private retentionAllowed = true;
  private timer: ReturnType<typeof setTimeout> | undefined;

  clear = (): void => {
    this.generation++;
    this.entry = undefined;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  };

  // Suspending retention does not cancel an explicitly requested export.
  // It invalidates any completed or in-flight reusable artifact instead.
  setRetentionAllowed(allowed: boolean): void {
    this.retentionAllowed = allowed;
    if (!allowed) this.clear();
  }

  async render(request: ReuseRequest, fresh: () => Promise<VivliostylePdfRenderResult>):
      Promise<{ artifact: VivliostylePdfRenderResult; reused: boolean }> {
    const assertCurrent = () => {
      request.assertCurrent();
      request.processor.assertCurrent();
    };
    assertCurrent();
    const scope = request.processor.kind === 'workstation' ? request.processor.renderReuseScope : undefined;
    const eligible = this.retentionAllowed && request.enabled && scope !== undefined &&
      request.html.length <= LOCAL_RENDER_REUSE_MAX_SOURCE_CHARS && request.fileName.length <= 512;
    const now = Date.now();
    const monotonicNow = performance.now();
    const entry = this.entry;
    if (eligible && entry && entry.scope === scope && entry.source === request.source &&
        entry.fileName === request.fileName && entry.html === request.html &&
        now >= entry.createdAt && now - entry.createdAt < LOCAL_RENDER_REUSE_TTL_MS &&
        monotonicNow >= entry.createdMonotonic &&
        monotonicNow - entry.createdMonotonic < LOCAL_RENDER_REUSE_TTL_MS) {
      // Return the same immutable Blob, but never let a caller mutate the
      // stored metadata. TTL is measured from the first render, not the hit.
      return { artifact: { ...entry.artifact }, reused: true };
    }

    this.clear();
    const generation = this.generation;
    const artifact = await fresh();
    assertCurrent();
    // Only successful, bounded, identified PDFs can be retained. The usual
    // export/build validation still runs for both hits and misses.
    if (eligible && scope !== undefined && generation === this.generation &&
        artifact.renderer === 'vivliostyle-cli' && artifact.rendererVersion &&
        artifact.rendererVersion !== 'unknown' &&
        artifact.blob.size >= 5 && artifact.blob.size <= LOCAL_RENDER_REUSE_MAX_PDF_BYTES &&
        await artifact.blob.slice(0, 5).text() === '%PDF-' &&
        (await artifact.blob.slice(-1024).text()).includes('%%EOF')) {
      assertCurrent();
      if (generation === this.generation) {
        this.entry = { source: request.source, html: request.html, fileName: request.fileName,
          scope, artifact: Object.freeze({ ...artifact }), createdAt: Date.now(), createdMonotonic: performance.now() };
        this.timer = setTimeout(this.clear, LOCAL_RENDER_REUSE_TTL_MS);
      }
    }
    assertCurrent();
    return { artifact, reused: false };
  }
}

/**
 * Keep optional reuse confined to a visible, presented document. A pagehide
 * may precede visibilitychange, so only pageshow may reopen that boundary.
 * Cleanup also prevents pending work from retaining a result after unmount.
 */
export function bindLocalPdfRenderReuseLifecycle(
  cache: LocalPdfRenderReuse,
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  let presented = true;
  const sync = () => cache.setRetentionAllowed(presented && doc.visibilityState === 'visible');
  const hide = () => { presented = false; sync(); };
  const show = () => { presented = true; sync(); };
  doc.addEventListener('visibilitychange', sync);
  win.addEventListener('pagehide', hide);
  win.addEventListener('pageshow', show);
  sync();
  return () => {
    doc.removeEventListener('visibilitychange', sync);
    win.removeEventListener('pagehide', hide);
    win.removeEventListener('pageshow', show);
    cache.setRetentionAllowed(false);
  };
}
