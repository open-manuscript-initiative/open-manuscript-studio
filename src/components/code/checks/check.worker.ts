import { analyze } from './analyze';
import type { CheckInput } from './protocol';

// Parse text only. Never load a runtime or evaluate the supplied program.
self.onmessage = ({ data }: MessageEvent<CheckInput>) => {
  try { self.postMessage(analyze(data)); }
  catch { self.postMessage(null); }
};
