import type { ProjectFile } from './project';
import { outline } from './outline';

self.onmessage = ({ data }: MessageEvent<{ files: ProjectFile[] }>) => {
  try { self.postMessage(outline(data.files)); }
  catch { self.postMessage(null); }
};
