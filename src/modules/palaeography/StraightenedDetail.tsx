import { useLayoutEffect, useRef } from 'react';
import { mapBox, type Box, type LineStrip } from './model';
import type { Scan } from './recognition';
import { stripTop } from './lineStraightening';

// Only a bounded display canvas. No source pixels, file identities or
// stored reading coordinates are modified by this rendering.
export function StraightenedDetail({ scan, box, strip, label }: { scan: Scan; box: Box; strip: LineStrip; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const clip = mapBox(box, scan.page, scan);
  const height = Math.max(1, Math.floor(clip.height * strip.height / box.height));
  useLayoutEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let x = 0; x < clip.width; x++) {
      const dy = Math.min(clip.height - height, Math.round(stripTop(strip.tops, (x + .5) / clip.width) * clip.height / box.height));
      ctx.drawImage(scan.canvas, clip.x + x, clip.y + dy, 1, height, x, 0, 1, height);
    }
  }, [scan, clip.x, clip.y, clip.width, clip.height, box.height, height, strip]);
  return <canvas aria-label={label} ref={ref} width={clip.width} height={height}/>;
}
