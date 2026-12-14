import { ImageEditingError } from '../model/imageEditing';
import { buildVectorFontOutlines } from './vectorFontOutlineKernel';
import type { VectorFontOutlineRequest, VectorFontOutlineReply } from './vectorFontOutlineProtocol';

// Uploaded font programs are never installed or evaluated. Parsing and path
// expansion run in a disposable local worker with a caller-owned deadline.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<VectorFontOutlineRequest>) => void) | null;
  postMessage: (response: VectorFontOutlineReply) => void;
};
scope.onmessage = ({ data }) => {
  scope.onmessage = null;
  try { scope.postMessage({ kind: 'vector-font-outline/1', status: 'completed', result: buildVectorFontOutlines(data) }); }
  catch (error) {
    const failure = error instanceof ImageEditingError ? error
      : new ImageEditingError('decode-failed', 'The selected font could not produce valid vector outlines.');
    scope.postMessage({ kind: 'vector-font-outline/1', status: 'failed', code: failure.code, message: failure.message });
  }
};
