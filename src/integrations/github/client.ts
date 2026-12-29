import { privateLatexSource } from '../../../scripts/code-tools/privateArchive.mjs';
import { assembled, reconcile, type Answers, type MergeFile } from './threeWay';
import { readBoundedResponseBlob } from '../../services/boundedResponseBlob';
import { sha256HexSync } from '../../model/stateDigest';
import { codeLimit, languages } from '../../model/codeFiles';

export const batchLimit = 8 * 1024 * 1024;
export const fileCountLimit = 20;
export type Failure = 'invalid' | 'denied' | 'missing' | 'changed' | 'limit' | 'network' | 'unknown' | 'binary' | 'stale' | 'packageError' | 'merge' | 'upToDate';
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
  return safePart(name) && !privateLatexSource(name, '') && name.includes('.') && extensions.has(name.split('.').pop()!.toLowerCase());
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

export type CoordinatedDraft = { repo: Repository; tag: string; commit: string; id: number; version: string };
export type BranchPlan = { listing: Listing; incoming: string; head: string; refId: string; ancestor: string;
  tree: string; files: MergeFile[] };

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
  async function request(path: string, max = 1024 * 1024, payload?: string, method: 'POST' | 'PATCH' | 'query' = 'POST'): Promise<unknown> {
    const write = payload && method !== 'query';
    const headers: Record<string, string> = { Accept: payload ? 'application/json' : 'application/vnd.github+json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(payload ? 60000 : 25000)]);
    try {
      const response = await fetch('https://api.github.com' + path, { method: payload ? method === 'query' ? 'POST' : method : 'GET',
        headers, body: payload, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal: bounded });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const status = response.status;
        throw new GitHubError(status === 404 ? 'missing' : [401, 403, 429].includes(status) ? 'denied'
          : [409, 422].includes(status) ? 'changed' : write ? 'unknown' : 'network');
      }
      const blob = await readBoundedResponseBlob(response, max, bounded);
      return JSON.parse(await blob.text());
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError(write ? 'unknown' : 'network');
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

  async function history(listing: Listing, file: RemoteFile) {
    requireValue(listing.files.includes(file) && oid(listing.head) && sourceFile(file.name));
    const query = new URLSearchParams({ sha: listing.head, path: [...parts(listing.folder), file.name].join('/'), per_page: '20' });
    const repo = parseRepo(listing.repo.name);
    const data = await request('/repos/' + repo + '/commits?' + query);
    requireValue(Array.isArray(data) && data.length <= 20);
    return data.map(item => {
      const row = record(item), commit = record(row.commit), author = record(commit.author);
      requireValue(oid(row.sha) && typeof commit.message === 'string' && typeof author.name === 'string' &&
        typeof author.date === 'string' && Number.isFinite(Date.parse(author.date)));
      return { sha: row.sha, title: commit.message.split('\n')[0]!.slice(0, 200), author: author.name.slice(0, 100),
        date: author.date, url: 'https://github.com/' + repo + '/commit/' + row.sha };
    });
  }

  // Read a historical text blob from the exact selected commit and path.
  // Never follow symlinks, executable modes, submodules or redirects.
  async function readRevision(listing: Listing, file: RemoteFile, revision: string) {
    requireValue(listing.files.includes(file) && sourceFile(file.name) && !file.executable && oid(revision));
    const base = '/repos/' + parseRepo(listing.repo.name) + '/git/';
    const commit = record(await request(base + 'commits/' + revision));
    requireValue(commit.sha === revision);
    let tree = record(commit.tree).sha;
    const path = [...parts(listing.folder), file.name];
    for (let depth = 0; depth < path.length; depth++) {
      requireValue(oid(tree));
      const response = record(await request(base + 'trees/' + tree, 4 * 1024 * 1024));
      requireValue(response.sha === tree && response.truncated === false && Array.isArray(response.tree) &&
        response.tree.length <= 10000, 'limit');
      const matches = response.tree.map(record).filter(row => row.path === path[depth]);
      requireValue(matches.length === 1, 'missing');
      const row = matches[0]!;
      requireValue(oid(row.sha));
      if (depth < path.length - 1) {
        requireValue(row.type === 'tree' && row.mode === '040000');
        tree = row.sha;
      } else {
        requireValue(row.type === 'blob' && row.mode === '100644' && typeof row.size === 'number' &&
          Number.isSafeInteger(row.size) && row.size >= 0 && row.size <= codeLimit, 'invalid');
        const historical = { name: file.name, sha: row.sha, size: row.size, executable: false };
        return read({ ...listing, files: [historical] }, historical);
      }
    }
    throw new GitHubError('missing');
  }

  // Read only immutable revisions. Never send local source or a draft line.
  async function lineHistory(listing: Listing, file: RemoteFile, lines: number) {
    requireValue(token, 'denied');
    requireValue(listing.files.includes(file) && oid(listing.head) && sourceFile(file.name));
    requireValue(Number.isSafeInteger(lines) && lines > 0 && lines <= 5000, 'limit');
    const repo = parseRepo(listing.repo.name);
    const [owner, name] = repo.split('/');
    const path = [...parts(listing.folder), file.name].join('/');
    const query = `query StudioLineHistory($owner: String!, $name: String!, $head: GitObjectID!, $path: String!) {
      repository(owner: $owner, name: $name) {
        object(oid: $head) {
          ... on Commit {
            oid
            blame(path: $path) {
              ranges { startingLine endingLine commit { oid messageHeadline authoredDate author { name } } }
            }
          }
        }
      }
    }`;
    const result = record(await request('/graphql', 4 * 1024 * 1024,
      JSON.stringify({ query, variables: { owner, name, head: listing.head, path } }), 'query'));
    requireValue(!result.errors, 'denied');
    const revision = record(record(record(result.data).repository).object);
    requireValue(revision.oid === listing.head);
    const ranges = record(revision.blame).ranges;
    requireValue(Array.isArray(ranges) && ranges.length <= lines);
    let next = 1;
    const rows = ranges.map(value => {
      const row = record(value), commit = record(row.commit);
      const start = row.startingLine, end = row.endingLine;
      const author = commit.author === null ? '' : record(commit.author).name;
      requireValue(typeof start === 'number' && start === next && typeof end === 'number' &&
        Number.isSafeInteger(end) && end >= start && end <= lines && oid(commit.oid) &&
        typeof commit.messageHeadline === 'string' && typeof commit.authoredDate === 'string' &&
        Number.isFinite(Date.parse(commit.authoredDate)) && typeof author === 'string');
      next = end + 1;
      return { start, end, sha: commit.oid, title: commit.messageHeadline.slice(0, 200),
        date: commit.authoredDate, author: author.slice(0, 100), url: 'https://github.com/' + repo + '/commit/' + commit.oid };
    });
    requireValue(next === lines + 1);
    return rows;
  }

  async function branchDistance(listing: Listing, base: string) {
    const { repo, head } = listing;
    requireValue(oid(head) && base !== listing.branch);
    const other = await reference(repo, base);
    const path = '/repos/' + parseRepo(repo.name) + '/compare/' + other.head + '...' + head;
    const data = record(await request(path + '?per_page=1', 8 * 1024 * 1024));
    const ahead = data.ahead_by, behind = data.behind_by;
    requireValue(record(data.base_commit).sha === other.head && typeof ahead === 'number' &&
      Number.isSafeInteger(ahead) && ahead >= 0 && typeof behind === 'number' && Number.isSafeInteger(behind) && behind >= 0);
    return { base, head, other: other.head, ahead, behind,
      url: 'https://github.com/' + repo.name + '/compare/' + other.head + '...' + head };
  }

  async function ensureCurrent(listing: Listing) {
    const { head, refId } = await reference(listing.repo, listing.branch);
    requireValue(head === listing.head && refId === listing.refId, 'changed');
    const info = record(await request('/repos/' + listing.repo.name));
    requireValue(info.id === listing.repo.id && info.private === listing.repo.private, 'changed');
    return info.default_branch;
  }

  async function commit(listing: Listing, files: { name: string; bytes: Uint8Array }[], message: string, assertCurrent: () => void) {
    requireValue(token, 'denied');
    requireValue(message.trim() && message.length <= 200 && !/[\r\n]/.test(message));
    requireValue(files.length && files.length <= fileCountLimit &&
      files.reduce((total, item) => total + item.bytes.length, 0) <= batchLimit, 'limit');
    requireValue(files.length === 1 || files.every(file => sourceFile(file.name)));
    // Full packages contain private source, metadata, assets and retained revisions.
    // A public remote must never receive them, even if a caller bypasses the dialog.
    requireValue(listing.repo.private || files.every(file => !/\.omi$/i.test(file.name)), 'denied');
    // A native recovery wrapper is never an ordinary source file, even if renamed.
    requireValue(files.every(({ name, bytes }) => /\.omi$/i.test(name) ||
      !privateLatexSource(name, new TextDecoder().decode(bytes))), 'denied');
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
  // Read complete trees by immutable commit ID. A folder-scoped diff or a
  // truncated compare response cannot safely describe a two-parent commit.
  async function snapshot(repo: Repository, sha: string) {
    const prefix = '/repos/' + parseRepo(repo.name) + '/git/';
    const commit = record(await request(prefix + 'commits/' + sha));
    const tree = record(commit.tree).sha;
    requireValue(commit.sha === sha && oid(tree));
    const response = record(await request(prefix + 'trees/' + tree + '?recursive=1', 8 * 1024 * 1024));
    requireValue(response.sha === tree && response.truncated === false && Array.isArray(response.tree) &&
      response.tree.length <= 20000, 'limit');
    const entries = new Map<string, Json>();
    for (const item of response.tree) {
      const entry = record(item);
      requireValue(typeof entry.path === 'string' && !entries.has(entry.path) && oid(entry.sha));
      entries.set(entry.path, entry);
    }
    return { tree, entries };
  }

  async function verifyHeads(listing: Listing, incoming: string, head: string, refId: string) {
    requireValue(await ensureCurrent(listing) === listing.repo.branch, 'changed');
    const current = await reference(listing.repo, incoming);
    requireValue(current.head === head && current.refId === refId, 'changed');
  }

  async function compareBranches(listing: Listing, incoming: string) {
    const { repo } = listing;
    requireValue(token, 'denied');
    requireValue(listing.branch !== repo.branch && listing.branch !== incoming && !listing.folder, 'merge');
    const other = await reference(repo, incoming);
    requireValue(await ensureCurrent(listing) === repo.branch, 'changed');
    const base = '/repos/' + repo.name;
    const comparison = record(await request(base + '/compare/' + listing.head + '...' + other.head + '?per_page=1',
      8 * 1024 * 1024));
    const ancestor = record(comparison.merge_base_commit).sha;
    requireValue(oid(ancestor) && record(comparison.base_commit).sha === listing.head);
    requireValue(ancestor !== other.head, 'upToDate');
    const ours = await snapshot(repo, listing.head);
    const theirs = await snapshot(repo, other.head);
    const common = ancestor === listing.head ? ours : await snapshot(repo, ancestor);
    const paths = new Set([...common.entries.keys(), ...theirs.entries.keys()]);
    const same = (left?: Json, right?: Json) => left?.sha === right?.sha && left?.mode === right?.mode;
    const changed: string[] = [];
    let total = 0;
    for (const path of paths) {
      const a = ours.entries.get(path);
      const o = common.entries.get(path);
      const b = theirs.entries.get(path);
      if (same(o, b) || same(a, b)) continue;
      const versions = [a, o, b].filter((item): item is Json => !!item);
      if (versions.every(v => v.type === 'tree' && v.mode === '040000')) continue;
      const names = path.split('/');
      requireValue(names.length <= 9 && names.every(safePart) && sourceFile(names.at(-1)!) &&
        versions.every(v => v.type === 'blob' && v.mode === '100644'), 'merge');
      for (const entry of versions) {
        requireValue(typeof entry.size === 'number' && Number.isSafeInteger(entry.size) &&
          entry.size >= 0 && entry.size <= codeLimit, 'limit');
        total += entry.size;
      }
      changed.push(path);
      requireValue(total <= batchLimit && changed.length <= fileCountLimit, 'limit');
    }
    const cache = new Map<string, string>();
    async function content(entry?: Json) {
      if (!entry) return null;
      const sha = String(entry.sha);
      if (!cache.has(sha)) {
        const file = { sha, name: String(entry.path), size: Number(entry.size), executable: false };
        const bytes = await read({ ...listing, files: [file] }, file);
        try {
          const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
          requireValue(!value.includes('\0'), 'binary');
          cache.set(sha, value);
        } catch { throw new GitHubError('binary'); }
      }
      return cache.get(sha)!;
    }
    const files: MergeFile[] = [];
    for (const path of changed) {
      const a = ours.entries.get(path);
      const b = theirs.entries.get(path);
      const local = await content(a);
      const original = await content(common.entries.get(path));
      const remote = await content(b);
      files.push({ path, ours: local, ancestor: original, theirs: remote, parts: reconcile(local, original, remote),
        theirsSha: b?.sha as string | undefined });
    }
    await verifyHeads(listing, incoming, other.head, other.refId);
    return { listing, incoming, head: other.head, refId: other.refId, ancestor, tree: ours.tree, files };
  }

  async function mergeBranches(plan: BranchPlan, answers: Answers, message: string, check: () => void) {
    const { listing, incoming, head, refId } = plan;
    const { repo, branch } = listing;
    requireValue(token && branch !== repo.branch && branch !== incoming && !listing.folder, 'denied');
    requireValue(message.trim() && message.length <= 200 && !/[\r\n]/.test(message));
    const tree = [];
    let total = 0;
    for (const file of plan.files) {
      const text = assembled(file, answers);
      requireValue(text !== undefined, 'merge');
      requireValue(text === null || !privateLatexSource(file.path, text), 'denied');
      if (text === file.ours) continue;
      const entry = { path: file.path, mode: '100644', type: 'blob' };
      if (text === file.theirs) tree.push({ ...entry, sha: file.theirsSha ?? null });
      else {
        requireValue(text !== null && !text.includes('\0') && !/^(?:<{7}|={7}|>{7})(?: |$)/m.test(text), 'merge');
        const size = new TextEncoder().encode(text).length;
        total += size;
        requireValue(size <= codeLimit && total <= batchLimit, 'limit');
        tree.push({ ...entry, content: text });
      }
    }
    const prefix = '/repos/' + parseRepo(repo.name) + '/git/';
    await verifyHeads(listing, incoming, head, refId);
    check();
    let sha = plan.tree;
    if (tree.length) {
      const result = record(await request(prefix + 'trees', 8 * 1024 * 1024, JSON.stringify({ base_tree: sha, tree })));
      requireValue(oid(result.sha), 'unknown');
      sha = result.sha;
    }
    check();
    const commit = record(await request(prefix + 'commits', 1024 * 1024, JSON.stringify({
      message: message.trim(), tree: sha, parents: [listing.head, head],
    })));
    requireValue(oid(commit.sha) && record(commit.tree).sha === sha && Array.isArray(commit.parents) &&
      commit.parents.length === 2 && record(commit.parents[0]).sha === listing.head &&
      record(commit.parents[1]).sha === head, 'unknown');
    // No branch moves until both refs and the editing session are checked again.
    await verifyHeads(listing, incoming, head, refId);
    check();
    const result = record(await request(prefix + 'refs/heads/' + encodedBranch(branch), 256 * 1024,
      JSON.stringify({ sha: commit.sha, force: false }), 'PATCH'));
    requireValue(result.ref === 'refs/heads/' + branch && record(result.object).sha === commit.sha, 'unknown');
    return commit.sha;
  }
  // The release tree contains only the reviewed snapshot. No default branch,
  // working branch, existing tag or pre-existing release is ever overwritten.
  type ReleaseEntry = { name: string; bytes: Uint8Array };
  const draftHandles = new WeakSet<CoordinatedDraft>();
  const releaseBody = 'Source and documentation are in the same immutable snapshot. See omi-release.json for the file SHA-256 manifest and omi-test-report.md for local test evidence.';
  function releaseVersion(version: string) {
    requireValue(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version) && version.length <= 64);
    return 'omi-v' + version;
  }
  async function releaseRepository(repo: Repository) {
    const info = record(await request('/repos/' + parseRepo(repo.name)));
    requireValue(info.id === repo.id && info.private === repo.private && typeof info.full_name === 'string' &&
      info.full_name.toLowerCase() === repo.name.toLowerCase(), 'changed');
  }
  async function releaseTag(repo: Repository, tag: string) {
    try {
      const row = record(await request('/repos/' + parseRepo(repo.name) + '/git/ref/tags/' + encodeURIComponent(tag)));
      const object = record(row.object);
      requireValue(row.ref === 'refs/tags/' + tag && object.type === 'commit' && oid(object.sha), 'changed');
      return object.sha;
    } catch (error) {
      if (error instanceof GitHubError && error.code === 'missing') return undefined;
      throw error;
    }
  }
  function validateRelease(entries: ReleaseEntry[], version: string, repo: Repository) {
    requireValue(entries.length >= 2 && entries.length <= 260 && entries.reduce((sum,e)=>sum+e.bytes.length,0) <= batchLimit, 'limit');
    const paths = new Set<string>();
    const decoded = entries.map(({name,bytes}) => {
      const segments = name.split('/');
      const key = name.normalize('NFC').toLowerCase();
      requireValue(segments.length <= 9 && segments.every(safePart) && sourceFile(segments.at(-1)!) && !paths.has(key) &&
        bytes.length <= codeLimit, 'invalid');
      paths.add(key);
      let content: string;
      try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new GitHubError('binary'); }
      requireValue(!content.includes('\0') && !privateLatexSource(name,content), 'denied');
      return { name, bytes, content };
    });
    for (const path of paths) {
      const segments = path.split('/');
      for (let i=1;i<segments.length;i++) requireValue(!paths.has(segments.slice(0,i).join('/')));
    }
    const manifest = decoded.find(e=>e.name==='omi-release.json');
    requireValue(manifest);
    let descriptor: Json;
    try { descriptor = record(JSON.parse(manifest.content)); } catch { throw new GitHubError('invalid'); }
    requireValue(descriptor.version===version && descriptor.format==='omi-development-release/1' &&
      typeof descriptor.snapshot==='string' && /^[a-f0-9]{64}$/.test(descriptor.snapshot) && Array.isArray(descriptor.files) &&
      descriptor.files.length===decoded.length-1);
    const expected = new Map(decoded.filter(e=>e!==manifest).map(e=>[e.name,sha256HexSync(e.bytes)]));
    for (const item of descriptor.files) {
      const row = record(item);
      requireValue(typeof row.path==='string' && expected.has(row.path) && expected.get(row.path)===row.sha256);
      expected.delete(row.path);
    }
    requireValue(!expected.size && (repo.private || !paths.has('omi-manuscript-paragraphs.json')), 'denied');
    return decoded;
  }
  async function blobOid(bytes: Uint8Array) {
    const prefix = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const joined = new Uint8Array(prefix.length + bytes.length);
    joined.set(prefix); joined.set(bytes,prefix.length);
    const result = await crypto.subtle.digest('SHA-1',joined);
    return [...new Uint8Array(result)].map(value=>value.toString(16).padStart(2,'0')).join('');
  }
  async function prepareCoordinatedRelease(repo: Repository, version: string, entries: ReleaseEntry[], check: () => void): Promise<CoordinatedDraft> {
    requireValue(token,'denied');
    const tag = releaseVersion(version);
    const decoded = validateRelease(entries,version,repo);
    await releaseRepository(repo);
    requireValue(!await releaseTag(repo,tag),'changed');
    const prefix = '/repos/' + parseRepo(repo.name);
    const expected = new Map(await Promise.all(decoded.map(async e=>[e.name,await blobOid(e.bytes)] as const)));
    check();
    const tree = record(await request(prefix+'/git/trees', 8*1024*1024, JSON.stringify({
      tree: decoded.map(e=>({path:e.name,mode:'100644',type:'blob',content:e.content})),
    })));
    requireValue(oid(tree.sha),'unknown');
    const readback = record(await request(prefix+'/git/trees/'+tree.sha+'?recursive=1',8*1024*1024));
    requireValue(readback.sha===tree.sha && readback.truncated===false && Array.isArray(readback.tree),'unknown');
    const directories = new Set(decoded.flatMap(e=>e.name.split('/').slice(0,-1).map((_,i)=>e.name.split('/').slice(0,i+1).join('/'))));
    for (const item of readback.tree) {
      const entry = record(item);
      if (entry.type==='tree' && entry.mode==='040000') { requireValue(typeof entry.path==='string' && directories.delete(entry.path),'unknown'); continue; }
      requireValue(entry.type==='blob' && entry.mode==='100644' && typeof entry.path==='string' &&
        expected.has(entry.path) && expected.get(entry.path)===entry.sha,'unknown');
      expected.delete(entry.path);
    }
    requireValue(!expected.size && !directories.size,'unknown');
    await releaseRepository(repo);
    check();
    const commit = record(await request(prefix+'/git/commits',1024*1024,JSON.stringify({
      message:'OMI coordinated release '+version,tree:tree.sha,parents:[],
    })));
    requireValue(oid(commit.sha) && record(commit.tree).sha===tree.sha && Array.isArray(commit.parents) && !commit.parents.length,'unknown');
    await releaseRepository(repo);
    requireValue(!await releaseTag(repo,tag),'changed');
    check();
    const release = record(await request(prefix+'/releases',1024*1024,JSON.stringify({
      tag_name:tag,target_commitish:commit.sha,name:'OMI coordinated release '+version,
      body:releaseBody,
      draft:true,prerelease:version.includes('-'),
    })));
    requireValue(typeof release.id==='number' && Number.isSafeInteger(release.id) && release.id>0 &&
      release.draft===true && release.tag_name===tag && release.target_commitish===commit.sha,'unknown');
    const draft: CoordinatedDraft = { repo:{...repo},tag,commit:commit.sha,id:release.id,version };
    Object.freeze(draft.repo); Object.freeze(draft); draftHandles.add(draft);
    return draft;
  }
  async function publishCoordinatedRelease(draft: CoordinatedDraft, check: () => void) {
    requireValue(token && draftHandles.has(draft),'denied');
    const {repo,tag,commit,id,version}=draft;
    requireValue(tag===releaseVersion(version) && oid(commit));
    const prefix = '/repos/' + parseRepo(repo.name);
    await releaseRepository(repo);
    const remote = record(await request(prefix+'/releases/'+id));
    requireValue(remote.id===id && remote.draft===true && remote.tag_name===tag && remote.target_commitish===commit && remote.name==='OMI coordinated release '+version && remote.body===releaseBody && Array.isArray(remote.assets) && !remote.assets.length,'changed');
    const existing = await releaseTag(repo,tag);
    requireValue(!existing || existing===commit,'changed');
    check();
    if (!existing) {
      const ref = record(await request(prefix+'/git/refs',256*1024,JSON.stringify({ref:'refs/tags/'+tag,sha:commit})));
      requireValue(ref.ref==='refs/tags/'+tag && record(ref.object).type==='commit' && record(ref.object).sha===commit,'unknown');
    }
    await releaseRepository(repo);
    requireValue(await releaseTag(repo,tag)===commit,'changed');
    check();
    const result = record(await request(prefix+'/releases/'+id,1024*1024,JSON.stringify({draft:false,tag_name:tag,target_commitish:commit}),'PATCH'));
    requireValue(result.id===id && result.draft===false && result.tag_name===tag,'unknown');
    requireValue(await releaseTag(repo,tag)===commit,'unknown');
    return 'https://github.com/'+repo.name+'/releases/tag/'+encodeURIComponent(tag);
  }
  return { repository, list, read, history, readRevision, lineHistory, branchDistance, ensureCurrent, commit, createBranch, openPull, compareBranches, mergeBranches, prepareCoordinatedRelease, publishCoordinatedRelease, authenticated: !!token };
}
