import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import {
  verifyWorkstationCleanup, workstationCancellationCheckpoint, workstationCleanupUnverified,
} from './workstationCancellation.js';

interface JobWorkspace {
  root: string;
  temp: string;
  cache: string;
  stages: Set<string>;
}
const workspace = new AsyncLocalStorage<JobWorkspace>();

/** One private workspace for an admitted local attempt, not an OS sandbox.
 * Never mutate process.env/cwd, and never accept a directory from a manuscript.
 * If tool termination or cleanup is uncertain, preserve the remaining
 * workspace for an operator; do not delete files a child may still use.
 */
export async function withWorkstationWorkspace<T>(operation: () => Promise<T>): Promise<T> {
  if (workspace.getStore()) throw new Error('Nested workstation workspace.');
  workstationCancellationCheckpoint();
  const root = await mkdtemp(join(await realpath(tmpdir()), 'omi-workstation-job-'));
  const temp = join(root, 'tmp');
  const cache = join(root, 'cache');
  try {
    await mkdir(temp, { mode: 0o700 });
    await mkdir(cache, { mode: 0o700 });
    workstationCancellationCheckpoint();
    return await workspace.run({ root, temp, cache, stages: new Set<string>() }, operation);
  } finally {
    if (!workstationCleanupUnverified()) {
      await verifyWorkstationCleanup(() => rm(root, { recursive: true, force: true }));
    }
  }
}

/** Internal stage labels only. Hosted/isolated worker calls retain their
 * existing independently created stage directories. */
export async function createPublicationStageDirectory(prefix: string): Promise<string> {
  if (!/^omi-[a-z0-9-]+-$/.test(prefix)) throw new Error('Invalid internal publication stage label.');
  workstationCancellationCheckpoint();
  const current = workspace.getStore();
  const directory = await mkdtemp(join(current?.root ?? tmpdir(), prefix));
  current?.stages.add(directory);
  return directory;
}

/** Only an owned, recorded direct child may be removed in a local workspace.
 * Do not attempt stage cleanup when a tool may still be running. */
export async function removePublicationStageDirectory(directory: string): Promise<void> {
  const current = workspace.getStore();
  if (current) {
    if (dirname(directory) !== current.root || !current.stages.has(directory)) {
      await verifyWorkstationCleanup(async () => { throw new Error('Unowned local stage directory.'); });
    }
    if (workstationCleanupUnverified()) return;
  }
  await verifyWorkstationCleanup(() => rm(directory, { recursive: true, force: true }));
  current?.stages.delete(directory);
}

/** Redirect cooperating child tools' temporary files and XDG caches. Keep
 * installed runtime/font discovery and existing environment allowlists.
 * Do not redirect HOME or claim that arbitrary applications honor these keys.
 */
export function workstationSubprocessEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const current = workspace.getStore();
  if (!current) return source;
  const result: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (!['TMP', 'TEMP', 'TMPDIR', 'XDG_CACHE_HOME'].includes(key.toUpperCase())) result[key] = value;
  }
  // An existing explicit stage-local TMPDIR (e.g. Java/press proof) is
  // safe to retain only when it is a recorded stage owned by this attempt.
  const explicit = source.TMPDIR;
  const localTemp = explicit && current.stages.has(explicit) ? explicit : current.temp;
  return { ...result, TMP: localTemp, TEMP: localTemp, TMPDIR: localTemp, XDG_CACHE_HOME: current.cache };
}

/** Internal assertion used for stage subprocesses; dependency probes may
 * deliberately use the installed runtime cwd, so cwd is not globally changed.
 */
export function isWorkstationWorkspacePath(path: string): boolean {
  const current = workspace.getStore();
  if (!current || !isAbsolute(path)) return false;
  const part = relative(current.root, path);
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep));
}
