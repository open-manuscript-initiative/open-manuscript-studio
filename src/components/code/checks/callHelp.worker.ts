import { callHelp } from './callHelp';
import type { SymbolRequest } from './symbols';

self.onmessage = ({ data }: MessageEvent<SymbolRequest>) => {
  try { self.postMessage(callHelp(data)); }
  catch { self.postMessage(null); }
};
