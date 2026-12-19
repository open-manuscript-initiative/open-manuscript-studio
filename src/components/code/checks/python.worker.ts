import { pythonSymbols } from './pythonSymbols';
import type { SymbolRequest } from './symbols';

self.onmessage = ({ data }: MessageEvent<SymbolRequest>) => {
  try { self.postMessage(pythonSymbols(data)); }
  catch { self.postMessage(null); }
};
