import { ImageEditingError } from '../model/imageEditing';
import { buildVectorPathOperation } from './vectorPathOperationsKernel';
import type { VectorPathOperationReply, VectorPathOperationRequest } from './vectorPathOperationsProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<VectorPathOperationRequest>) => void) | null;
  postMessage: (response: VectorPathOperationReply) => void;
};
scope.onmessage = ({ data }) => {
  scope.onmessage = null;
  try { scope.postMessage({ kind: 'vector-path-operation/1', status: 'completed', ...buildVectorPathOperation(data) }); }
  catch (error) {
    const failure = error instanceof ImageEditingError ? error
      : new ImageEditingError('render-failed', 'The local path operation could not be completed.');
    scope.postMessage({ kind: 'vector-path-operation/1', status: 'failed', code: failure.code, message: failure.message });
  }
};
