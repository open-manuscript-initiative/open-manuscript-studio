import {
  checkpointLimits, currentChoices, emptyDecisions, loadDecisionGroup, loadDecisions, maxDecisionFiles,
  type Choice, type Comparison, type Decisions,
} from './graphMergeCheckpoint';
import { graphReviewLimit, reviewGraphMerge, type Choices, type GraphChange } from './mergeResearchGraph';
import { validateResearchProject, type ResearchProjectFile } from './projectFile';

export interface PreviousAnswers {
  state: Decisions;
  eligible: number;
  excluded: number;
}

// Both comparisons must have been computed with the same base, local copy
// and source mode. Compare each value separately to distinguish absence from null.
function matchingSlots(prior: GraphChange[], next: GraphChange[]) {
  if (Math.max(prior.length, next.length) > checkpointLimits.slots) return;
  const key = ({ group, id, path }: GraphChange) => JSON.stringify([group, id, path]);
  const old = new Map(prior.map((item, i) => [key(item), i]));
  if (old.size !== prior.length || new Set(next.map(key)).size !== next.length) return;
  return next.map(item => {
    const index = old.get(key(item));
    if (index === undefined) return null;
    const before = prior[index];
    return (['base', 'local', 'remote'] as const).every(side =>
      JSON.stringify(item[side]) === JSON.stringify(before[side])) ? index : null;
  });
}

// Count distinct questions, even if several files answered the same one.
function remap(slots: (number | null)[], answers: Choices[]) {
  const count = (rows: Choices[]) => rows[0].filter((_, i) => rows.some(row => row[i])).length;
  const vectors = answers.map(row => slots.map(i => i === null ? null : row[i]));
  const eligible = count(vectors);
  return { vectors, eligible, excluded: count(answers) - eligible };
}

export function previousAnswers(
  base: ResearchProjectFile, local: ResearchProjectFile, remote: ResearchProjectFile,
  latest: ResearchProjectFile, choices: Choices, lines: boolean,
): PreviousAnswers | undefined {
  const prior = reviewGraphMerge(base, local, remote, [], lines);
  const next = reviewGraphMerge(base, local, latest, [], lines);
  if (prior.problem === 'incompatible' || next.problem === 'incompatible' || prior.conflicts.length !== choices.length) return;
  const slots = matchingSlots(prior.conflicts, next.conflicts);
  if (!slots) return;
  const { vectors, eligible, excluded } = remap(slots, [choices]);
  return { state: { ...emptyDecisions(), initial: vectors[0] }, eligible, excluded };
}

// Export the snapshot shown in the review, never a later read of the linked
// file. Compact JSON remains readable by Studio if indentation exceeds 8 MiB.
export function comparisonCopy(remote: ResearchProjectFile) {
  const pretty = JSON.stringify(remote, null, 2);
  return new TextEncoder().encode(pretty).byteLength <= graphReviewLimit ? pretty : JSON.stringify(remote);
}

function readCopy(bytes: ArrayBuffer) {
  if (bytes.byteLength > graphReviewLimit) throw new Error('copyLimit');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // One colon outside strings per member. JSON.parse drops duplicate keys,
  // so compare this count to all surviving members, including nested objects.
  let members = 0, quoted = false;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === '\\') i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ':') members++;
  }
  const project: unknown = JSON.parse(raw, (_, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('copy');
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  if (members) throw new Error('copy');
  validateResearchProject(project);
  return project;
}

export async function recoverDecisions(context: Comparison, copy: File, files: File[]) {
  if (copy.size > graphReviewLimit) throw new Error('copyLimit');
  if (!files.length || files.length > maxDecisionFiles) throw new Error('files');
  if (files.some(file => file.size > checkpointLimits.bytes)) throw new Error('limit');
  const remote = readCopy(await copy.arrayBuffer());
  const { base, local, sourceLines } = context;
  const prior = reviewGraphMerge(base, local, remote, [], sourceLines);
  if (prior.problem === 'incompatible' || !prior.conflicts.length) throw new Error('mismatch');
  const slots = matchingSlots(prior.conflicts, context.conflicts);
  if (!slots) throw new Error('limit');
  // Verify every file (including redo) against the reconstructed comparison.
  // Never reuse the old file's slot numbers or history in the current review.
  const old = { ...context, remote, conflicts: prior.conflicts };
  const answers: Choice[][] = files.length === 1
    ? [currentChoices(await loadDecisions(old, new Uint8Array(await files[0].arrayBuffer())))]
    : await loadDecisionGroup(old, files);
  return remap(slots, answers);
}
