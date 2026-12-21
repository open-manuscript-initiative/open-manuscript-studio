import { checkpointLimits, emptyDecisions, type Decisions } from './graphMergeCheckpoint';
import { reviewGraphMerge, type Choices, type GraphChange } from './mergeResearchGraph';
import type { ResearchProjectFile } from './projectFile';

export interface PreviousAnswers {
  state: Decisions;
  eligible: number;
  excluded: number;
}

// Only two live comparisons with the same base, local copy and source mode
// can use this path. A checkpoint alone has no previous values to compare.
export function previousAnswers(
  base: ResearchProjectFile, local: ResearchProjectFile, remote: ResearchProjectFile,
  latest: ResearchProjectFile, choices: Choices, lines: boolean,
): PreviousAnswers | undefined {
  const prior = reviewGraphMerge(base, local, remote, [], lines);
  const next = reviewGraphMerge(base, local, latest, [], lines);
  if (prior.problem === 'incompatible' || next.problem === 'incompatible' ||
      prior.conflicts.length !== choices.length || choices.length > checkpointLimits.slots ||
      next.conflicts.length > checkpointLimits.slots) return;

  // Preserve the distinction between an absent value and JSON null.
  const key = ({ group, id, path }: GraphChange) => JSON.stringify([group, id, path]);
  const old = new Map(prior.conflicts.map((item, i) => [key(item), i]));
  if (old.size !== choices.length || new Set(next.conflicts.map(key)).size !== next.conflicts.length) return;
  const initial = next.conflicts.map(item => {
    const index = old.get(key(item));
    if (index === undefined || !choices[index]) return null;
    const before = prior.conflicts[index];
    return (['base', 'local', 'remote'] as const).every(side =>
      JSON.stringify(item[side]) === JSON.stringify(before[side])) ? choices[index] : null;
  });
  const eligible = initial.filter(Boolean).length;
  return { state: { ...emptyDecisions(), initial }, eligible, excluded: choices.filter(Boolean).length - eligible };
}
