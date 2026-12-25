import { validInputs } from '../../model/codeFiles';
import { runtimeMatches, validRun } from '../../model/runRecord';
import type { OmiTableBlockData, OmiChartBlockData } from '../../types/omi';

export interface LinkedPublication {
  manuscriptId: string;
  sourceId: string;
  current: () => boolean;
  subscribe: (notify: () => void) => () => void;
}

// CodeEditor resolves the recorded dependency keys against the open files
// before setting status. A manual link or a legacy digest alone cannot
// establish which run was applied. Only codePublicationSource hashes this
// local description. Never put it in either file or in a React key.
export function linkedResultBinding(
  { manuscriptId, sourceId }: Pick<LinkedPublication, 'manuscriptId' | 'sourceId'>,
  item: { id: string; linked: boolean; status?: string; data: OmiTableBlockData | OmiChartBlockData },
  language: string, base: string | undefined,
) {
  const { data } = item;
  const { sourceCodeDigest: digest, sourceCodeInputs: keys, sourceCodeRun: run } = data;
  if (!manuscriptId || !sourceId || !item.id || item.id === sourceId || !item.linked ||
      item.status !== 'current' || data.sourceCodeBlockId !== sourceId ||
      !validRun(run) || run.language !== language || run.digest !== base || !runtimeMatches(language, run.runtime) ||
      !digest || !/^[a-f0-9]{64}$/.test(digest) || (keys !== undefined && !validInputs(keys)) ||
      (!keys?.length && (digest !== base || run.inputs.length || run.packages.length || run.parameters !== undefined))) return;
  const header = data.kind === 'chart' || data.headerRows === 1;
  return JSON.stringify(['omi-linked-result/1', manuscriptId, sourceId, item.id, digest, keys ?? [],
    run.at, run.entry, run.language, run.runtime, run.digest, run.inputs.map(file => [file.path, file.digest]),
    run.packages, run.parameters, data.kind, data.kind === 'chart' ? data.chartType : data.headerRows ?? 0,
    // Preserve even a blank heading that the publication profile numbers automatically.
    header ? data.cells[0] : null]);
}
