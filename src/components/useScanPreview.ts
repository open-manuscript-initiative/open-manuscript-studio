import { useEffect, useMemo, useState } from 'react';
import type { ImageEditingSession } from '../app/imageEditingActions';
import type { ImageEditRecipe } from '../model/imageEditing';
import type { ScanCorners } from '../model/scanCorrection';
import { renderEditedImage } from '../services/imageEditing';

/** A preview belongs to exactly one scan and draft. A superseded bitmap
 * cannot be accepted, used to detect a border, or shown under new handles. */
export function useScanPreview(session: ImageEditingSession | null, recipe: ImageEditRecipe | undefined, perspective?: ScanCorners) {
  const request = useMemo(() => session && recipe ? { session, recipe, perspective } : undefined,
    [session, recipe, perspective]);
  const [preview, setPreview] = useState<{ request: typeof request; url?: string; failed?: boolean }>();
  useEffect(() => {
    setPreview(undefined);
    if (!request) return;
    const { session, recipe, perspective } = request;
    const controller = new AbortController();
    const { signal } = controller;
    let url = '';
    const timer = setTimeout(() => {
      void renderEditedImage(session.sourceBytes, session.sourceMediaType, recipe, { perspective, previewMaxEdge: 1200, signal })
        .then(result => {
          if (signal.aborted) return;
          url = URL.createObjectURL(result.blob);
          setPreview({ request, url });
        }).catch(() => {
          if (!signal.aborted) setPreview({ request, failed: true });
        });
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [request]);
  return preview?.request === request ? preview : undefined;
}
