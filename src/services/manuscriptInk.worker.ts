import { detectManuscriptInk, type InkDetection } from './manuscriptInk';

self.onmessage = ({ data }: MessageEvent<InkDetection>) => {
  const mask = detectManuscriptInk(data);
  self.postMessage(mask, { transfer: [mask.buffer] });
};
