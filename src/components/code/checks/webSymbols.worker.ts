import { webSymbols } from './webSymbols';
import type { SymbolRequest } from './symbols';

self.onmessage = ({ data }: MessageEvent<SymbolRequest>) => {
  try { self.postMessage(webSymbols(data) ?? null); }
  catch { self.postMessage(null); }
};
