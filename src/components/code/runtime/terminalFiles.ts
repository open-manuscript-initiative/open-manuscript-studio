import { reconcile, type MergeFile } from '../../../integrations/github/threeWay';
import { projectLimit, fileLimit } from '../checks/project';
import { privateLatexSource } from '../../../../scripts/code-tools/privateArchive.mjs';
import { validProjectPath } from '../../../model/codeFiles';
import { sha256HexSync } from '../../../model/stateDigest';
import { maxSource } from './protocol';

type Reply = { status?: unknown; versions?: unknown; digest?: unknown; names?: unknown; data?: unknown; truncated?: unknown };
export type Observed = { names: string[]; truncated: boolean; digests: Map<string, string | null> };
type Request = (payload: object) => Promise<unknown>;
const validName = (name: unknown): name is string =>
  typeof name === 'string' && validProjectPath(name) && !privateLatexSource(name, '');

export function fingerprint(source: string) {
  return sha256HexSync(new TextEncoder().encode(source));
}

export const editorText = (source: string) => source.replace(/\r\n?/g, '\n');

export function validTerminalText(name: string, source: string) {
  return validName(name) && !source.includes('\0') && !privateLatexSource(name, source) &&
    new TextEncoder().encode(source).length <= maxSource;
}

function check(name: string, source: string) {
  if (!validTerminalText(name, source)) throw Error('Invalid terminal file');
}

function listing({ names, truncated }: Reply) {
  if (!Array.isArray(names) || names.length > fileLimit || !names.every(validName) || typeof truncated !== 'boolean' ||
      new Set(names.map(name => name.normalize())).size !== names.length) throw Error('Invalid file list');
  return { names: names as string[], truncated };
}

export function terminalFiles(request: Request, files: { name: string; source: string }[], supportsWatch = false) {
  // Common ancestors survive panel hides and tab switches, never a new shell.
  // Compare editor text with normalized line endings, but keep the raw
  // guest digest on the preview for compare-and-swap writes.
  const baseline = new Map<string, string>();
  const ancestors = new Map<string, { text: string; size: number }>();
  let bytes = 0;
  function remember(name: string, source: string) {
    check(name, source);
    const text = editorText(source);
    const size = new TextEncoder().encode(text).length;
    bytes -= ancestors.get(name)?.size ?? 0;
    ancestors.delete(name);
    while (ancestors.size >= fileLimit || bytes + size > projectLimit) {
      const oldest = ancestors.keys().next().value!;
      bytes -= ancestors.get(oldest)!.size;
      ancestors.delete(oldest);
      baseline.delete(oldest);
    }
    bytes += size;
    ancestors.set(name, { text, size });
    baseline.set(name, fingerprint(text));
  }
  for (const file of files) remember(file.name, file.source);

  function compare(name: string, local?: string, remote?: string) {
    const ours = local === undefined ? undefined : editorText(local);
    const theirs = remote === undefined ? undefined : editorText(remote);
    const ancestor = ancestors.get(name)?.text;
    const equal = ours === theirs;
    const conflict = !equal && ours !== ancestor && theirs !== ancestor;
    // Never invent an ancestor for new, evicted or missing files.
    const plan: MergeFile | undefined = conflict && ours !== undefined && theirs !== undefined &&
      ancestor !== undefined && validTerminalText(name, ours) && validTerminalText(name, theirs)
      ? { path: name, ours, theirs, ancestor, parts: reconcile(ours, ancestor, theirs) } : undefined;
    return { equal, conflict, plan };
  }
  async function send(job: object) {
    const reply = await request(job) as Reply;
    if (reply?.status !== 'ok') throw Error('File unavailable or changed');
    return reply;
  }
  // The broker allows a single file operation at a time. A manual review
  // takes priority over future checks, including during a tab switch.
  let pending: Promise<Reply> | undefined;
  let manual = false;
  const watch = supportsWatch ? {
    enabled: false,
    async poll(): Promise<Observed | undefined> {
      if (manual || pending) return;
      const names = [...baseline.keys()];
      try {
        pending = send({ op: 'versions', names });
        const reply = await pending;
        const { versions } = reply;
        if (!Array.isArray(versions) || versions.length !== names.length ||
            !versions.every(v => v === null || v === 'blocked' || (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))))
          throw Error('Invalid terminal versions');
        return { ...listing(reply), digests: new Map<string, string | null>(names.map((name, i) => [name, versions[i]])) };
      } finally { pending = undefined; }
    },
    async review(action: () => Promise<void>) {
      if (manual) throw Error('Review in progress');
      manual = true;
      try {
        if (pending) await pending.catch(() => {});
        await action();
      } finally { manual = false; }
    },
  } : undefined;
  return {
    baseline, remember, compare, watch,
    async list() { return listing(await send({ op: 'list' })); },
    async read(name: string) {
      check(name, '');
      const { data, digest } = await send({ op: 'read', name });
      if (typeof data !== 'string' || data.length > 349528) throw Error('Invalid file');
      if (digest === null && !data) return { digest, source: undefined };
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      if (typeof digest !== 'string' || sha256HexSync(bytes) !== digest) throw Error('Invalid file digest');
      const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      check(name, source);
      return { digest, source };
    },
    async write(name: string, source: string, expected: string | null) {
      check(name, source);
      const { digest } = await send({ op: 'write', name, expected, source });
      if (digest !== fingerprint(source)) throw Error('Unexpected file version');
      remember(name, source);
    },
  };
}

export type FileSync = ReturnType<typeof terminalFiles>;
