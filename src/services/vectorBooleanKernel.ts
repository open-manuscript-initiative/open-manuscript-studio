import paper from 'paper/dist/paper-core.js';
import { ImageEditingError } from '../model/imageEditing';
import { readVectorPath, serializeVectorPath } from '../model/vectorDocumentEditing';
import { validateVectorBooleanRequest, VECTOR_BOOLEAN_MAX_OUTPUT_SEGMENTS, type VectorBooleanRequest } from './vectorBooleanProtocol';

/** Curve intersections run without a DOM, canvas, rasterization, or network. */
export function buildVectorBoolean(request: VectorBooleanRequest): string {
  validateVectorBooleanRequest(request);
  const scope = new paper.PaperScope();
  const project = new scope.Project(new scope.Size(1, 1));
  const method = { union: 'unite', intersection: 'intersect', subtract: 'subtract', exclude: 'exclude' } as const;
  try {
    const paths = request.paths.map(input => {
      const path = new scope.CompoundPath({ pathData: input.d, insert: false });
      path.fillRule = input.fillRule;
      path.transform(new scope.Matrix(...input.matrix));
      return path;
    });
    let result: paper.PathItem = paths[0]!;
    for (const path of paths.slice(1)) {
      const next = result[method[request.operation]](path, { insert: false, trace: true });
      result.remove(); path.remove(); result = next.reorient(true, true);
      const count = readVectorPath(result.pathData).length;
      if (count > VECTOR_BOOLEAN_MAX_OUTPUT_SEGMENTS)
        throw new ImageEditingError('output-limit', 'The geometric result contains too many editable path nodes.');
    }
    // Paper retains cubic curves and contour winding. Normalization keeps the
    // node editor independent of its compact H/V/S output formatting.
    const precise = result as paper.PathItem & { getPathData(matrix: null, precision: number): string };
    return serializeVectorPath(readVectorPath(precise.getPathData(null, 12)));
  } catch (error) {
    if (error instanceof ImageEditingError) throw error;
    throw new ImageEditingError('render-failed', 'These paths could not be combined without losing their geometry. The original objects have been retained.');
  } finally { project.remove(); }
}
