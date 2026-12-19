import { readBoundedResponseBlob } from '../../services/boundedResponseBlob';
import { codeLimit, languages } from '../../model/codeFiles';

export const batchLimit = 8 * 1024 * 1024;
export const fileCountLimit = 20;
export type Failure = 'invalid' | 'denied' | 'missing' | 'changed' | 'limit' | 'network' | 'unknown' | 'binary' | 'stale' | 'packageError';
export class GitHubError extends Error {
  readonly code: Failure;
  constructor(code: Failure) { super(code); this.code = code; }
}

function requireValue(test: unknown, code: Failure = 'invalid'): asserts test {
  if (!test) throw new GitHubError(code);
}
const oid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id);
const extensions = new Set<string>([...Object.values(languages).flat(), 'csv', 'tsv', 'toml', 'ipynb', 'mdx', 'tex', 'bib', 'rs', 'jl', 'm', 'qmd', 'rmd', 'scss', 'graphql', 'vue', 'svelte']);
export function safePart(name: string) {
  return !!name && !name.startsWith('.') && !/[. ]$/.test(name) && !name.startsWith(' ') &&
    !/[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(name) && name.normalize('NFC') === name && new TextEncoder().encode(name).length <= 255;
}
export function sourceFile(name: string) {
  return safePart(name) && name.includes('.') && extensions.has(name.split('.').pop()!.toLowerCase());
}
export function parseRepo(input: string) {
  const trimmed = input.trim().replace(/\/$/, '');
  const name = trimmed.replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '');
  requireValue(!/\.git$/i.test(name));
  requireValue(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/i.test(name) && !/^\.+$/.test(name.split('/')[1]!));
  return name;
}
function parts(folder: string) {
  const segments = folder ? folder.split('/') : [];
  requireValue(segments.length <= 8 && segments.every(safePart));
  return segments;
}
function encodedBranch(branch: string) {
  requireValue(!!branch && branch.length <= 255 && !branch.startsWith('-') && !branch.includes('..') &&
    !branch.includes('@{') && !/[\s~^?*[]/u.test(branch) &&
    branch.split('/').every(part => safePart(part) && !part.endsWith('.lock')));
  return branch.split('/').map(encodeURIComponent).join('/');
}

type Json = Record<string, unknown>;
function record(data: unknown): Json {
  requireValue(data && typeof data === 'object' && !Array.isArray(data));
  return data as Json;
}

export type Repository = { name: string; id: number; branch: string; branches: string[]; private: boolean };
export type RemoteFile = { name: string; sha: string; size: number; executable: boolean };
export type Listing = { repo: Repository; branch: string; folder: string; head: string; refId: string;
  files: RemoteFile[]; folders: string[]; blocked: string[]; newFolder: boolean };

function toBase64(bytes: Uint8Array) {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

const mutation = `mutation StudioProjectCommit($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;

// A token lives only in the open dialog. No redirects, server proxy, session
// cookies, data-dependent hosts, or raw GitHub error messages.
export function github(token: string, signal: AbortSignal) {
  token = token.trim();
  requireValue(!token || /^[a-zA-Z0-9_]{10,512}$/.test(token), 'denied');
  async function request(path: string, max = 1024 * 1024, payload?: string): Promise<unknown> {
    const headers: Record<string, string> = { Accept: payload ? 'application/json' : 'application/vnd.github+json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(payload ? 60000 : 25000)]);
    try {
      const response = await fetch('https://api.github.com' + path, { method: payload ? 'POST' : 'GET',
        headers, body: payload, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal: bounded });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const status = response.status;
        throw new GitHubError(status === 404 ? 'missing' : [401, 403, 429].includes(status) ? 'denied'
          : [409, 422].includes(status) ? 'changed' : payload ? 'unknown' : 'network');
      }
      const blob = await readBoundedResponseBlob(response, max, bounded);
      return JSON.parse(await blob.text());
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError(payload ? 'unknown' : 'network');
    }
  }

  async function repository(input: string): Promise<Repository> {
    const name = parseRepo(input);
    const info = record(await request('/repos/' + name));
    requireValue(typeof info.full_name === 'string' && info.full_name.toLowerCase() === name.toLowerCase() &&
      typeof info.id === 'number' && Number.isSafeInteger(info.id) && typeof info.private === 'boolean' &&
      typeof info.default_branch === 'string');
    const page = await request('/repos/' + name + '/branches?per_page=100');
    requireValue(Array.isArray(page) && page.length > 0, 'missing');
    const branches = page.map(item => record(item).name).filter((item): item is string => typeof item === 'string');
    return { name: info.full_name, id: info.id, private: info.private, branch: info.default_branch, branches };
  }

  async function reference(repo: Repository, branch: string) {
    const ref = record(await request('/repos/' + parseRepo(repo.name) + '/git/ref/heads/' + encodedBranch(branch)));
    const target = record(ref.object);
    requireValue(ref.ref === 'refs/heads/' + branch && typeof ref.node_id === 'string' && !!ref.node_id &&
      target.type === 'commit' && oid(target.sha));
    return { head: target.sha, refId: ref.node_id };
  }

  async function list(repo: Repository, branch: string, folder: string): Promise<Listing> {
    const path = parts(folder);
    const { head, refId } = await reference(repo, branch);
    const base = '/repos/' + repo.name + '/git/';
    const commit = record(await request(base + 'commits/' + head));
    requireValue(commit.sha === head);
    let tree = record(commit.tree).sha;
    const result: Listing = { repo, branch, folder, head, refId, files: [], folders: [], blocked: [], newFolder: false };
    for (let depth = 0; depth <= path.length; depth++) {
      requireValue(oid(tree));
      const response = record(await request(base + 'trees/' + tree, 4 * 1024 * 1024));
      requireValue(response.sha === tree && response.truncated === false && Array.isArray(response.tree) &&
        response.tree.length <= 10000, 'limit');
      const entries = response.tree.map(record);
      const names = new Set<string>();
      for (const entry of entries) {
        requireValue(typeof entry.path === 'string' && !names.has(entry.path) && oid(entry.sha));
        names.add(entry.path);
      }
      if (depth < path.length) {
        const child = entries.find(e => e.path === path[depth]);
        if (!child) {
          requireValue(!entries.some(e => String(e.path).toLowerCase() === path[depth]!.toLowerCase()));
          return { ...result, newFolder: true };
        }
        requireValue(child.type === 'tree' && child.mode === '040000');
        tree = child.sha;
        continue;
      }
      for (const entry of entries) {
        const name = String(entry.path);
        if (entry.type === 'tree' && entry.mode === '040000' && safePart(name)) result.folders.push(name);
        if (entry.type !== 'blob' || !['100644', '100755'].includes(String(entry.mode)) ||
            typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size) || entry.size < 0 ||
            !safePart(name) || !(sourceFile(name) || /\.omi$/i.test(name))) {
          result.blocked.push(name);
          continue;
        }
        result.files.push({ name, sha: String(entry.sha), size: entry.size, executable: entry.mode === '100755' });
      }
    }
    return result;
  }

  async function read(listing: Listing, file: RemoteFile) {
    const max = /\.omi$/i.test(file.name) ? batchLimit : codeLimit;
    requireValue(listing.files.includes(file) && oid(file.sha) && file.size <= max, 'limit');
    const response = record(await request('/repos/' + parseRepo(listing.repo.name) + '/git/blobs/' + file.sha, max * 2 + 4096));
    requireValue(response.sha === file.sha && response.encoding === 'base64' && response.size === file.size &&
      typeof response.content === 'string');
    let binary: string;
    try { binary = atob(response.content); } catch { throw new GitHubError('binary'); }
    requireValue(binary.length === file.size);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  async function ensureCurrent(listing: Listing) {
    const { head, refId } = await reference(listing.repo, listing.branch);
    requireValue(head === listing.head && refId === listing.refId, 'changed');
    const info = record(await request('/repos/' + listing.repo.name));
    requireValue(info.id === listing.repo.id && info.private === listing.repo.private, 'changed');
  }

  async function commit(listing: Listing, files: { name: string; bytes: Uint8Array }[], message: string, assertCurrent: () => void) {
    requireValue(token, 'denied');
    requireValue(message.trim() && message.length <= 200 && !/[\r\n]/.test(message));
    requireValue(files.length && files.length <= fileCountLimit &&
      files.reduce((total, item) => total + item.bytes.length, 0) <= batchLimit, 'limit');
    requireValue(files.length === 1 || files.every(file => sourceFile(file.name)));
    const used = new Set<string>();
    const additions = files.map(({ name, bytes }) => {
      const key = name.toLowerCase();
      requireValue(safePart(name) && ((sourceFile(name) && bytes.length <= codeLimit) || /\.omi$/i.test(name)) &&
        !used.has(key) && !listing.blocked.some(item => item.toLowerCase() === key) &&
        !listing.files.some(item => item.name.toLowerCase() === key && (item.name !== name || item.executable)));
      used.add(key);
      return { path: [...parts(listing.folder), name].join('/'), contents: toBase64(bytes) };
    });
    const input = { branch: { id: listing.refId }, expectedHeadOid: listing.head,
      message: { headline: message.trim() }, fileChanges: { additions } };
    await ensureCurrent(listing);
    assertCurrent();
    const response = record(await request('/graphql', 256 * 1024, JSON.stringify({ query: mutation, variables: { input } })));
    if (Array.isArray(response.errors) && response.errors.length) {
      const types = response.errors.map(item => record(item).type);
      throw new GitHubError(types.includes('STALE_DATA') ? 'changed' : types.includes('FORBIDDEN') ? 'denied' : 'unknown');
    }
    const result = (response.data as { createCommitOnBranch?: { commit?: { oid?: unknown } } } | null)?.createCommitOnBranch?.commit?.oid;
    requireValue(oid(result) && result !== listing.head, 'unknown');
    return result;
  }
  async function createBranch(listing: Listing, name: string, check: () => void) {
    requireValue(token, 'denied');
    encodedBranch(name);
    requireValue(name !== listing.branch && !listing.repo.branches.includes(name));
    await ensureCurrent(listing);
    check();
    const ref = 'refs/heads/' + name;
    const created = record(await request('/repos/' + listing.repo.name + '/git/refs', 256 * 1024,
      JSON.stringify({ ref, sha: listing.head })));
    requireValue(created.ref === ref && record(created.object).sha === listing.head, 'unknown');
  }

  async function openPull(listing: Listing, base: string, title: string, check: () => void) {
    requireValue(token, 'denied');
    requireValue(base !== listing.branch && title.trim() && title.length <= 200 && !/[\r\n]/.test(title));
    const destination = await reference(listing.repo, base);
    requireValue(destination.head !== listing.head);
    await ensureCurrent(listing);
    check();
    const pull = record(await request('/repos/' + listing.repo.name + '/pulls', 1024 * 1024,
      JSON.stringify({ base, head: listing.branch, title: title.trim() })));
    requireValue(typeof pull.number === 'number' && Number.isSafeInteger(pull.number) && pull.number > 0 &&
      record(pull.head).ref === listing.branch && record(pull.base).ref === base, 'unknown');
    return 'https://github.com/' + listing.repo.name + '/pull/' + pull.number;
  }
  return { repository, list, read, ensureCurrent, commit, createBranch, openPull, authenticated: !!token };
}
