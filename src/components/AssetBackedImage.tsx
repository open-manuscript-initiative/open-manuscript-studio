import { useEffect, useRef, useState } from 'react';

import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getAssetPayload } from '../services/assetRepository';
import { screenImageBudget, screenImageRendition, type RasterSize, type ScreenImageResult } from '../services/screenImageRendition';
import type { OmiImageBlockData } from '../types/omi';

export function AssetBackedImage({
  visual, onDimensions, lightweight = false, screenResolution = false,
}: {
  visual: OmiImageBlockData;
  onDimensions?: (width: number, height: number) => void;
  lightweight?: boolean;
  screenResolution?: boolean;
}) {
  const manuscriptId = useStudioStore((state) => state.manuscript.id);
  const { locale } = useTranslation();
  const unavailableLabel = locale.split('-')[0] === 'hu'
    ? 'A képernyős előnézet erőforráskorlát vagy dekódolási hiba miatt nem érhető el. Az eredeti kép változatlan; válts teljes grafikai nézetre.'
    : locale.split('-')[0] === 'de'
      ? 'Bildschirmvorschau wegen Ressourcenlimit oder Dekodierfehler nicht verfügbar. Das Original bleibt unverändert; zur vollständigen Grafikansicht wechseln.'
      : 'Screen preview unavailable due to a resource limit or decoding failure. The original is unchanged; switch to full graphics.';
  const placeholderRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    // A new presentation session starts with only nearby images decoded.
    if (!screenResolution) setNearViewport(false);
  }, [screenResolution]);
  // Deferred loading must include image decoding/raster resampling, not merely
  // the <img> request after an expensive preview blob has already been built.
  useEffect(() => {
    if (!screenResolution || nearViewport) return;
    const target = placeholderRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '600px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [screenResolution, nearViewport]);
  const deferScreenImage = screenResolution && !nearViewport;
  // Do not briefly mount the original full-resolution image on entering
  // presentation mode: wait for the device-sized rendition instead.
  const [resolvedSrc, setResolvedSrc] = useState(screenResolution ? '' : visual.src);
  const sourceDimensions = useRef<RasterSize | undefined>(undefined);
  const [previewUnavailable, setPreviewUnavailable] = useState(false);

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | undefined;
    sourceDimensions.current = undefined;
    setPreviewUnavailable(false);
    setResolvedSrc(screenResolution ? '' : visual.src);
    if (deferScreenImage) return () => undefined;

    const inlineRaster = screenResolution && /^data:image\/(?:png|jpeg|webp);base64,/i.test(visual.src);
    if (!visual.assetId && !inlineRaster) return () => undefined;
    const controller = new AbortController();

    // Legacy embedded raster images have no assetId; support those without
    // touching external or potentially cross-origin image URLs.
    const payload = visual.assetId
      ? getAssetPayload(manuscriptId, visual.assetId)
      : Promise.resolve(decodeEmbeddedRaster(visual.src));
    void payload.then(async (bytes) => {
        if (!bytes || disposed) {
          if (!bytes && !disposed) setResolvedSrc(visual.src);
          return;
        }
        const result: ScreenImageResult = screenResolution
          ? await screenImageRendition(
              bytes, visual.mediaType || visual.src.match(/^data:(image\/[^;,]+)/i)?.[1] || 'application/octet-stream',
              // Match the actual on-screen frame when possible rather than
              // preparing a viewport-wide bitmap for a small inline image.
              screenImageBudget(
                Math.min(window.innerWidth, placeholderRef.current?.getBoundingClientRect().width || window.innerWidth),
                Math.min(window.innerHeight, placeholderRef.current?.getBoundingClientRect().height || window.innerHeight),
                window.devicePixelRatio,
              ),
              Number.isFinite(visual.width) && Number.isFinite(visual.height)
                && (visual.width ?? 0) > 0 && (visual.height ?? 0) > 0
                ? { width: visual.width!, height: visual.height! }
                : undefined,
              controller.signal,
            )
          : { blob: new Blob([Uint8Array.from(bytes)], { type: visual.mediaType || 'application/octet-stream' }),
              originalDimensions: undefined };
        if (disposed) return;
        sourceDimensions.current = result.originalDimensions;
        if (result.previewUnavailable) {
          setPreviewUnavailable(true);
          setResolvedSrc('');
          return;
        }
        objectUrl = URL.createObjectURL(result.blob);
        setResolvedSrc(objectUrl);
      })
      .catch(() => {
        // A missing cache must not make a scholarly image disappear.
        if (!disposed) setResolvedSrc(visual.src);
      });

    return () => {
      disposed = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [manuscriptId, visual.assetId, visual.mediaType, visual.src, visual.width, visual.height, screenResolution, deferScreenImage]);

  return !deferScreenImage && resolvedSrc ? (
    <img
      src={resolvedSrc}
      alt={visual.alt}
      loading={lightweight || screenResolution ? 'lazy' : undefined}
      decoding={lightweight || screenResolution ? 'async' : undefined}
      onLoad={(event) => {
        // Image annotations use the original asset's pixel coordinate system,
        // not that of a resized presentation-only rendition.
        const source = sourceDimensions.current;
        onDimensions?.(source?.width ?? event.currentTarget.naturalWidth,
          source?.height ?? event.currentTarget.naturalHeight);
      }}
    />
  ) : (
    <div
      ref={placeholderRef}
      className="omi-image-asset-placeholder"
      style={screenResolution && visual.width && visual.height
        ? { aspectRatio: `${visual.width} / ${visual.height}` }
        : undefined}
      role="img"
      aria-label={previewUnavailable ? unavailableLabel : visual.alt || visual.fileName || 'Image asset'}
      title={previewUnavailable ? unavailableLabel : undefined}
    >{previewUnavailable && <small>{unavailableLabel}</small>}</div>
  );
}

/** Decode only inline raster payloads after the image enters the viewport. */
function decodeEmbeddedRaster(src: string): Uint8Array | undefined {
  const match = /^data:image\/(?:png|jpeg|webp);base64,/i.exec(src);
  if (!match) return undefined;
  try {
    const binary = atob(src.slice(match[0].length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return undefined;
  }
}
