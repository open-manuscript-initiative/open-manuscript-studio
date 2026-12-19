import { planRename } from './rename';
import { analyzeProject } from './analyzeProject';
import type { ProjectFile, ProjectInput } from './project';
import { analyze } from './analyze';
import type { CheckInput } from './protocol';

// Parse text only. Never load a runtime or evaluate the supplied program.
self.onmessage = ({ data }: MessageEvent<CheckInput | ProjectInput | { files: ProjectFile[]; previous: string }>) => {
  try { self.postMessage('previous' in data ? planRename(data.files, data.previous) : 'files' in data ? analyzeProject(data) : analyze(data)); }
  catch { self.postMessage(null); }
};
