import { dataSymbols, type DataQuery } from './dataSymbols';

self.onmessage = ({ data }: MessageEvent<DataQuery>) => self.postMessage(dataSymbols(data));
