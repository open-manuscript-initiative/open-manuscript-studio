import { detectRows } from './lineDetection';
import type { Box } from './model';
import { findSimilar, pageInk, type Query, type InkPage } from './matching';

export type Job = { action: 'detect'; input: Parameters<typeof pageInk>[0] } | { action: 'match'; input: Query }
  | { action: 'rows'; page: InkPage; area: Box };
self.onmessage = ({ data }: MessageEvent<Job>) => {
  if (data.action === 'detect') {
    const page = pageInk(data.input);
    self.postMessage(page.mask, { transfer: [page.mask.buffer] });
  } else if (data.action === 'rows') self.postMessage(detectRows(data.page, data.area));
  else self.postMessage(findSimilar(data.input));
};
