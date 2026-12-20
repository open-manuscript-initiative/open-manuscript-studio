import type { Node } from '@tiptap/pm/model';
import { lineChanges, stagedText, type LineChange } from './lineChanges';
import type { EditorState } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { validProjectPath } from '../../model/codeFiles';
import { codeFileName, codeLimit, languageForFile, linkedSource, manuscriptOutput, readCodeFile, sourceLanguage } from '../../editor/codeDocument';
import { batchLimit, fileCountLimit, GitHubError, sourceFile, type Listing, type RemoteFile } from './client';

type Local = { node: Node; pos: number };
export type Pair = { name: string; local?: Local; remote?: RemoteFile };
export type Review = Pair & { changes?: LineChange[]; format?: { bom: boolean; eol: string }; text?: string; bytes?: Uint8Array; same: boolean };

export function sourcePairs(doc: Node, listing: Listing, folder = '') {
  if (folder && !validProjectPath(folder + '/a')) throw new GitHubError('invalid');
  const prefix = folder ? folder + '/' : '';
  const groups = new Map<string, Pair>();
  const blocked = new Set(listing.blocked.map(name => name.toLowerCase()));
  const skipped = new Set<string>();
  function add(name: string, value: Local | RemoteFile) {
    const key = name.toLowerCase();
    const pair = groups.get(key) ?? { name };
    if (!sourceFile(name) || blocked.has(key) || pair.name !== name || ('node' in value ? pair.local : pair.remote)) {
      blocked.add(key);
      skipped.add(name);
      return;
    }
    if ('node' in value) pair.local = value;
    else pair.remote = value;
    groups.set(key, pair);
  }
  doc.forEach((node, pos) => {
    if (node.type.name !== 'codeBlock' || node.attrs.language === 'output') return;
    const full = String(node.attrs.omiSourceName || 'source');
    if (!full.startsWith(prefix) || full.slice(prefix.length).includes('/')) return;
    const raw = full.slice(prefix.length);
    const name = codeFileName(String(raw), sourceLanguage(node.attrs.language));
    if (linkedSource(doc, node.attrs.omiBlockId)?.pos !== pos || (raw !== name && String(raw).includes('.'))) {
      blocked.add(name.toLowerCase());
      skipped.add(name);
    } else add(name, { node, pos });
  });
  for (const file of listing.files) if (sourceFile(file.name)) {
    if (prefix && !validProjectPath(prefix + file.name)) skipped.add(file.name);
    else add(file.name, file);
  }
  const pairs = [...groups.values()].filter(item => !blocked.has(item.name.toLowerCase()));
  return { pairs, skipped: [...skipped] };
}

export async function reviewSources(pairs: Pair[], read: (file: RemoteFile) => Promise<Uint8Array<ArrayBuffer>>) {
  if (!pairs.length || pairs.length > fileCountLimit) throw new GitHubError('limit');
  const reviews: Review[] = [];
  let total = 0;
  for (const pair of pairs) {
    let source;
    let mixed = false;
    if (pair.remote) {
      if (pair.remote.size > codeLimit || pair.remote.size + total > batchLimit) throw new GitHubError('limit');
      const bytes = await read(pair.remote);
      try { source = readCodeFile(bytes.buffer); } catch { throw new GitHubError('binary'); }
      mixed = new Set(new TextDecoder().decode(bytes).match(/\r\n?|\n/g)).size > 1;
      if (manuscriptOutput(source.text) !== source.text) throw new GitHubError('binary');
    }
    const local = pair.local?.node.textContent;
    let bytes: Uint8Array | undefined;
    if (local !== undefined) {
      if (local.length > codeLimit) throw new GitHubError('limit');
      bytes = new TextEncoder().encode((source?.bom ? '\uFEFF' : '') + local.replace(/\r\n?/g, '\n').replace(/\n/g, source?.eol ?? '\n'));
      if (bytes.length > codeLimit) throw new GitHubError('limit');
    }
    total += Math.max(bytes?.length ?? 0, pair.remote?.size ?? 0);
    if (total > batchLimit) throw new GitHubError('limit');
    const changes = source && local !== undefined && !mixed && local !== source.text ? lineChanges(source.text, local) : undefined;
    reviews.push({ ...pair, ...(changes && source ? { changes, format: { bom: source.bom, eol: source.eol } } : {}), text: source?.text, bytes, same: local !== undefined && local === source?.text });
  }
  return reviews;
}

export function stagedSource(item: Review, excluded?: Set<number>) {
  if (!excluded?.size) return { text: item.local?.node.textContent, bytes: item.bytes };
  if (!item.changes || !item.format || item.text === undefined) throw new GitHubError('invalid');
  const text = stagedText(item.text, item.changes, excluded);
  const bytes = text === item.text ? undefined : new TextEncoder().encode(
    (item.format.bom ? '\uFEFF' : '') + text.replace(/\n/g, item.format.eol));
  return { text, bytes };
}

// Resolutions are applied to the editable project first. Publishing a resolved
// version requires a fresh comparison and explicit approval of the new bytes.
export function resolveSources(changes: Review[], edits: ReadonlyMap<string, string>) {
  let total = 0;
  return changes.map(item => {
    const text = edits.get(item.name) ?? item.text;
    if (text === undefined || manuscriptOutput(text) !== text || text.includes('\0')) throw new GitHubError('invalid');
    const size = new TextEncoder().encode(text).length;
    total += size;
    if (size > codeLimit || total > batchLimit) throw new GitHubError('limit');
    return { ...item, text, same: text === item.local?.node.textContent };
  });
}

// One history entry. Existing source IDs, hidden flags and linked visuals stay
// in place. Newly imported code starts hidden and is never executed here.
export function pullSources(state: EditorState, reviews: Review[], folder = '') {
  const tr = closeHistory(state.tr);
  const { schema } = state;
  for (const { local, text, name, same } of reviews) {
    if (same) continue;
    if (text === undefined) throw new GitHubError('invalid');
    const content = text ? schema.text(text) : undefined;
    if (local) {
      if (state.doc.nodeAt(local.pos) !== local.node) throw new GitHubError('stale');
      const pos = tr.mapping.map(local.pos);
      tr.replaceWith(pos, pos + local.node.nodeSize, local.node.type.create(local.node.attrs, content));
    } else {
      const path = folder ? folder + '/' + name : name;
      if (folder && !validProjectPath(path)) throw new GitHubError('invalid');
      const id = crypto.randomUUID();
      tr.insert(tr.doc.content.size, schema.node('codeBlock', {
        omiBlockId: id, omiAnchorId: id, omiBlockType: 'paragraph', omiSourceName: path,
        omiSectionId: state.doc.lastChild?.attrs.omiSectionId, language: languageForFile(name), omiHideFromPublication: true,
      }, content));
    }
  }
  return tr;
}

export function changedRange(left: string, right: string) {
  let start = 0;
  let end = left.length;
  let other = right.length;
  while (start < end && left[start] === right[start]) start++;
  while (end > start && other > start && left[end - 1] === right[other - 1]) { end--; other--; }
  return [left.slice(0, start), left.slice(start, end), left.slice(end)];
}
