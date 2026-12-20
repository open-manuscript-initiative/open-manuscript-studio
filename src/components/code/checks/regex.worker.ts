import { matchPattern, type PatternRequest } from '../../../model/projectRegex';
self.onmessage = ({ data }: MessageEvent<PatternRequest>) => self.postMessage(matchPattern(data));
