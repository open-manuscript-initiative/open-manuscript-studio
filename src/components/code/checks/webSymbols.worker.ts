import { latexSymbols } from '../latex/language';
import { webSymbols } from './webSymbols';
import type { SymbolRequest } from './symbols';

self.onmessage = ({ data }: MessageEvent<SymbolRequest>) => {
  try { self.postMessage((data.files[0]?.language === 'latex' ? latexSymbols(data) : webSymbols(data)) ?? null); }
  catch { self.postMessage(null); }
};
