import { ImageEditingError } from '../model/imageEditing';
import { buildVectorBoolean } from './vectorBooleanKernel';
import type { VectorBooleanRequest, VectorBooleanReply } from './vectorBooleanProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<VectorBooleanRequest>) => void) | null;
  postMessage: (response: VectorBooleanReply) => void;
};
scope.onmessage = ({ data }) => {
  scope.onmessage = null;
  try { scope.postMessage({ kind: 'vector-boolean/1', status: 'completed', d: buildVectorBoolean(data) }); }
  catch (error) {
    const failure = error instanceof ImageEditingError ? error
      : new ImageEditingError('render-failed', 'The geometric operation could not be completed.');
    scope.postMessage({ kind: 'vector-boolean/1', status: 'failed', code: failure.code, message: failure.message });
  }
};
