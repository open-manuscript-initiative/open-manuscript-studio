import { ImageEditingError } from '../model/imageEditing';
import { buildRasterVectorization } from './rasterVectorizationKernel';
import type { RasterVectorizationRequest, RasterVectorizationReply } from './rasterVectorizationProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RasterVectorizationRequest>) => void) | null;
  postMessage: (response: RasterVectorizationReply) => void;
};

scope.onmessage = ({ data }) => {
  scope.onmessage = null;
  try { scope.postMessage({ kind: 'raster-vectorization/1', status: 'completed', result: buildRasterVectorization(data) }); }
  catch (error) {
    const failure = error instanceof ImageEditingError ? error
      : new ImageEditingError('render-failed', 'The image could not be vectorized. The original image has been retained.');
    scope.postMessage({ kind: 'raster-vectorization/1', status: 'failed', code: failure.code, message: failure.message });
  }
};
