import { analyzeProject } from './analyzeProject';
import type { ProjectInput } from './project';
import { analyze } from './analyze';
import type { CheckInput } from './protocol';

// Parse text only. Never load a runtime or evaluate the supplied program.
self.onmessage = ({ data }: MessageEvent<CheckInput | ProjectInput>) => {
  try { self.postMessage('files' in data ? analyzeProject(data) : analyze(data)); }
  catch { self.postMessage(null); }
};
