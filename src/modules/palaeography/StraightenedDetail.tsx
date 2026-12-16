import { useLayoutEffect, useRef } from 'react';
import { mapBox, type Box, type LineStrip } from './model';
import type { Scan } from './recognition';
import { stripTop } from './lineStraightening';

// Only a bounded display canvas. No source pixels, file identities or
// stored reading coordinates are modified by this rendering.
export function StraightenedDetail({ scan, box, strip, label, range }: {
  scan: Scan; box: Box; strip: LineStrip; label: string; range?: { left: number; right: number };
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const clip = mapBox(box, scan.page, scan);
  const height = Math.max(1, Math.floor(clip.height * strip.height / box.height));
  // Cropping a part must keep the original sampling positions on the curve.
  const start = range ? Math.min(clip.width - 1, Math.round(range.left * clip.width / box.width)) : 0;
  const end = range ? Math.max(start + 1, Math.round(range.right * clip.width / box.width)) : clip.width;
  useLayoutEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let x = start; x < end; x++) {
      const dy = Math.min(clip.height - height, Math.round(stripTop(strip.tops, (x + .5) / clip.width) * clip.height / box.height));
      ctx.drawImage(scan.canvas, clip.x + x, clip.y + dy, 1, height, x - start, 0, 1, height);
    }
  }, [scan, clip.x, clip.y, clip.width, clip.height, box.height, height, strip, start, end]);
  return <canvas aria-label={label} ref={ref} width={end - start} height={height}/>;
}
