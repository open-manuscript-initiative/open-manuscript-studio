// OMI-SPEC-360 · graph-review-checkpoint 0.1.0, compatible with OMI #411.
import { sha256Hex } from '../../model/assets';
import validate from '../../schemas/generated/graphReviewCheckpoint.js';
import { GRAPH_SCHEMA } from './model';
import { GRAPH_RESOURCE_TYPE, type ResearchProjectFile } from './projectFile';
import type { GraphChange, Side } from './mergeResearchGraph';

export const checkpointLimits = { bytes: 512 * 1024, slots: 4096, actions: 1024 } as const;
export type Choice = Side | null;
type Step = [number, Choice | 'reset'];
export interface Decisions {
  initial: Choice[];
  actions: Step[];
  position: number;
  cursor: number;
}
export interface Comparison {
  base: ResearchProjectFile;
  local: ResearchProjectFile;
  remote: ResearchProjectFile;
  sourceLines: boolean;
  conflicts: GraphChange[];
}
interface Checkpoint {
  format: 'omi-graph-review-checkpoint';
  version: '0.1.0';
  reviewId: string;
  sourceLines: boolean;
  slots: [string, Choice][];
  actions: Step[];
  position: number;
  cursor: number;
  checksum: string;
}

export function emptyDecisions(): Decisions {
  return { initial: [], actions: [], position: 0, cursor: 0 };
}

function check(ok: unknown, code = 'invalid'): asserts ok {
  if (!ok) throw new Error(code);
}

function apply(values: Choice[], [index, choice]: Step) {
  check(Number.isInteger(index) && index >= 0 && index < values.length);
  if (choice === 'reset') {
    check(values.some(Boolean));
    values.fill(null);
  } else {
    check(values[index] !== choice);
    values[index] = choice;
  }
}

export function currentChoices(state: Decisions) {
  const values = state.initial.slice();
  for (let i = 0; i < state.position; i++) apply(values, state.actions[i]);
  return values;
}

export function decide(state: Decisions, length: number, choice: Step[1]): Decisions {
  const actions = state.actions.slice(0, state.position);
  let initial = state.initial.length ? state.initial : Array<Choice>(length).fill(null);
  if (actions.length === checkpointLimits.actions) {
    initial = currentChoices({ ...state, position: 1 });
    actions.shift();
  }
  actions.push([state.cursor, choice]);
  return { initial, actions, cursor: state.cursor, position: actions.length };
}

export function travel(state: Decisions, undo: boolean): Decisions {
  const step = state.actions[undo ? state.position - 1 : state.position];
  return step ? { ...state, cursor: step[0], position: state.position + (undo ? -1 : 1) } : state;
}

const hash = (text: string) => sha256Hex(new TextEncoder().encode(text));
const digest = (tuple: unknown[]) => hash(JSON.stringify(tuple));
const checksum = (d: Omit<Checkpoint, 'checksum'>) =>
  digest([d.format, d.version, d.reviewId, d.sourceLines, d.slots, d.actions, d.position, d.cursor]);

async function identity({ base, local, remote, conflicts, sourceLines }: Comparison) {
  check(conflicts.length && conflicts.length <= checkpointLimits.slots, 'limit');
  const target = base.resources.find(r => r.resourceType === GRAPH_RESOURCE_TYPE && r.schemaVersion === GRAPH_SCHEMA);
  check(target);
  // Studio stores parsed projects. Use the same UTF-8 bytes as its project
  // export for each snapshot, independent of the cloud provider's formatting.
  const [a, b, c] = await Promise.all([base, local, remote].map(p => hash(JSON.stringify(p, null, 2))));
  const coarse = await digest([a, b, c, c, base.projectId, target.resourceId]);
  const reviewId = await hash('graph-items/1/' + (sourceLines ? 'lines:' : 'text:') + coarse);
  const keys = await Promise.all(conflicts.map(({ group, id, path, local, remote }) => {
    // OMI uses delete-edit for records and collection members. Atomic
    // top-level fields, including a removed property, use edit-edit.
    const member = !path.length || (path.length > 1 && path[0] !== 'from');
    const deletion = member && (local === undefined || remote === undefined);
    return digest([reviewId, group, id, path, deletion ? 'delete-edit' : 'edit-edit']);
  }));
  check(new Set(keys).size === keys.length);
  return { reviewId, keys, coarse };
}

export async function saveDecisions(context: Comparison, state: Decisions) {
  return encode(context, state, await identity(context));
}

// Project and conflict hashes are invariant for this mounted comparison.
export async function autosaveTarget(context: Comparison, storageKey: string, mode: string) {
  const target = await identity(context);
  return {
    scope: await digest(['studio', storageKey, mode, target.coarse]),
    lines: context.sourceLines,
    encode: (state: Decisions) => encode(context, state, target),
  };
}

async function encode(context: Comparison, state: Decisions, { reviewId, keys }: Awaited<ReturnType<typeof identity>>) {
  const data: Omit<Checkpoint, 'checksum'> = {
    format: 'omi-graph-review-checkpoint', version: '0.1.0', reviewId, sourceLines: context.sourceLines,
    slots: keys.map((key, i) => [key, state.initial[i] ?? null]),
    actions: state.actions, position: state.position, cursor: state.cursor,
  };
  const file = { ...data, checksum: await checksum(data) };
  check(validate(file));
  return JSON.stringify(file);
}

export async function loadDecisions(context: Comparison, bytes: Uint8Array): Promise<Decisions> {
  return decodeDecisions(context, bytes, () => identity(context));
}

export const maxDecisionFiles = 8;

export async function loadDecisionGroup(context: Comparison, files: File[]) {
  check(files.length >= 2 && files.length <= maxDecisionFiles, 'files');
  check(files.every(file => file.size <= checkpointLimits.bytes), 'limit');
  const target = await identity(context);
  const vectors: Choice[][] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const state = await decodeDecisions(context, bytes, async () => target);
    vectors.push(currentChoices(state));
  }
  return vectors;
}

async function decodeDecisions(context: Comparison, bytes: Uint8Array, identify: () => ReturnType<typeof identity>) {
  check(bytes.byteLength <= checkpointLimits.bytes, 'limit');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // This closed schema has exactly nine root members, no nested objects
  // and no colon in any permitted string. Catch even escaped duplicate keys
  // before JSON.parse could discard a previous value.
  check(raw.match(/:/g)?.length === 9);
  const file: Checkpoint = JSON.parse(raw);
  check(validate(file));
  check(file.checksum === await checksum(file), 'damaged');
  check(file.sourceLines === context.sourceLines, 'mode');
  const { reviewId, keys } = await identify();
  check(reviewId === file.reviewId && keys.length === file.slots.length, 'mismatch');
  const positions = new Map(keys.map((key, i) => [key, i]));
  const order = file.slots.map(([key]) => {
    const index = positions.get(key);
    check(index !== undefined && positions.delete(key), 'mismatch');
    return index;
  });
  const initial = Array<Choice>(keys.length);
  file.slots.forEach(([, value], i) => { initial[order[i]] = value; });
  check(file.cursor < keys.length && file.position <= file.actions.length);
  const probe = initial.slice();
  const actions = file.actions.map(([slot, choice]): Step => {
    const step: Step = [order[slot], choice];
    apply(probe, step); // Also verify every step in the redo suffix.
    return step;
  });
  return { initial, actions, cursor: order[file.cursor], position: file.position };
}

// loadDecisions has already validated and remapped the file's slots.
// Only its active choices participate in a selective import.
export function compareDecisions(state: Decisions, incoming: Decisions) {
  const values = currentChoices(incoming);
  const local = state.initial.length ? currentChoices(state) : Array<Choice>(values.length).fill(null);
  check(local.length === values.length && values.length > 0 && values.length <= checkpointLimits.slots);
  const available: number[] = [], disputed: number[] = [];
  let agreed = 0, retained = 0;
  values.forEach((value, i) => {
    if (!value) { if (local[i]) retained++; }
    else if (!local[i]) available.push(i);
    else if (value !== local[i]) disputed.push(i);
    else agreed++;
  });
  return { local, values, available, disputed, agreed, retained };
}

// Start a new branch at the current undo position. Record ordinary decisions
// in display order so 0.1.0 readers can undo them one at a time.
export function takeDecisions(state: Decisions, incoming: Decisions, selected: ReadonlySet<number>): Decisions {
  const { available, disputed, values } = compareDecisions(state, incoming);
  check(selected.size && selected.size <= checkpointLimits.actions, 'limit');
  const indices = [...available, ...disputed].filter(i => selected.has(i)).sort((a, b) => a - b);
  check(indices.length === selected.size);
  const fold = Math.max(0, state.position + indices.length - checkpointLimits.actions);
  const initial = state.initial.length ? currentChoices({ ...state, position: fold }) : Array<Choice>(values.length).fill(null);
  const actions = state.actions.slice(fold, state.position);
  for (const index of indices) actions.push([index, values[index]]);
  return { initial, actions, position: actions.length, cursor: indices.at(-1)! };
}

// Group comparison only offers active answers. An abstention or a local
// decision always prevents bulk selection, even with a clear majority.
export function groupDecisions(state: Decisions, vectors: Choice[][]) {
  check(vectors.length >= 2 && vectors.length <= maxDecisionFiles, 'files');
  const size = vectors[0].length;
  const local = state.initial.length ? currentChoices(state) : Array<Choice>(size).fill(null);
  check(size && size <= checkpointLimits.slots && size === local.length && vectors.every(v => v.length === size));
  const manual: number[] = [];
  const unanimous = new Map<number, Side>();
  for (let i = 0; i < size; i++) {
    const answers = new Set(vectors.map(v => v[i]));
    check([...answers].every(v => v === null || v === 'local' || v === 'remote'));
    const first = vectors[0][i];
    if (!local[i] && answers.size === 1 && first) unanimous.set(i, first);
    else if ([...answers].some(v => v && v !== local[i])) manual.push(i);
  }
  return { local, manual, unanimous };
}

export function takeGroup(state: Decisions, vectors: Choice[][], selected: ReadonlyMap<number, Side>) {
  const { local } = groupDecisions(state, vectors);
  const initial = Array<Choice>(local.length).fill(null);
  for (const [i, side] of selected) {
    check((side === 'local' || side === 'remote') && vectors.some(v => v[i] === side));
    initial[i] = side;
  }
  return takeDecisions(state, { ...emptyDecisions(), initial }, new Set(selected.keys()));
}
