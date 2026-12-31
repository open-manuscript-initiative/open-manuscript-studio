import { privateLatexSource } from '../../../../scripts/code-tools/privateArchive.mjs';
import { validProjectPath } from '../../../model/codeFiles';
import { sha256HexSync } from '../../../model/stateDigest';
import { maxSource } from './protocol';

type Reply = { status?: unknown; digest?: unknown; names?: unknown; data?: unknown; truncated?: unknown };
type Request = (payload: object) => Promise<unknown>;
const validName = (name: unknown): name is string =>
  typeof name === 'string' && validProjectPath(name) && !privateLatexSource(name, '');

export function fingerprint(source: string) {
  return sha256HexSync(new TextEncoder().encode(source));
}

function check(name: string, source: string) {
  if (!validName(name) || source.includes('\0') || privateLatexSource(name, source) ||
      new TextEncoder().encode(source).length > maxSource) throw Error('Invalid terminal file');
}

export function terminalFiles(request: Request, files: { name: string; source: string }[]) {
  // Common ancestors survive panel hides and tab switches, never a new shell.
  const baseline = new Map(files.map(f => [f.name, fingerprint(f.source)]));
  async function send(job: object) {
    const reply = await request(job) as Reply;
    if (reply?.status !== 'ok') throw Error('File unavailable or changed');
    return reply;
  }
  return {
    baseline,
    async list() {
      const { names, truncated } = await send({ op: 'list' });
      if (!Array.isArray(names) || names.length > 256 || !names.every(validName) || typeof truncated !== 'boolean')
        throw Error('Invalid file list');
      return { names: names as string[], truncated };
    },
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
      baseline.set(name, digest);
    },
  };
}

export type FileSync = ReturnType<typeof terminalFiles>;
