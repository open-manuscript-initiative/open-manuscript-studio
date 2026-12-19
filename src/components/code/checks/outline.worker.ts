import type { ActionRequest } from './actionProtocol';
import { codeActions } from './codeActions';
import type { ProjectFile } from './project';
import { outline } from './outline';

self.onmessage = ({ data }: MessageEvent<ActionRequest | { files: ProjectFile[] }>) => {
  try { self.postMessage('action' in data ? codeActions(data) : outline(data.files)); }
  catch { self.postMessage(null); }
};
