import { findSimilar, pageInk, type Query } from './matching';

export type Job = { action: 'detect'; input: Parameters<typeof pageInk>[0] } | { action: 'match'; input: Query };
self.onmessage = ({ data }: MessageEvent<Job>) => {
  if (data.action === 'detect') {
    const page = pageInk(data.input);
    self.postMessage(page.mask, { transfer: [page.mask.buffer] });
  } else self.postMessage(findSimilar(data.input));
};
