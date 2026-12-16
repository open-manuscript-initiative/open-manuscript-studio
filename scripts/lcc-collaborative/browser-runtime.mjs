import * as Y from 'yjs';
import { BLOCK_ID, SECTION_ID } from './fixture.mjs';

const fail = () => { throw new Error('LCC_BROWSER_INVALID_SHARED_STATE'); };

/** Loaded through Vite's normal dependency graph, so this observes the same
 * Yjs implementation as the mounted editor. Never writes to a live document. */
export function captureYjsState(document) {
  if (!(document instanceof Y.Doc)) fail();
  const rootIds = [...document.share.keys()];
  if (rootIds.length !== 1 || rootIds[0] !== SECTION_ID) fail();
  const fragment = document.getXmlFragment(SECTION_ID);
  const paragraph = fragment.toArray()[0];
  if (fragment.length !== 1 || !(paragraph instanceof Y.XmlElement) ||
      paragraph.nodeName !== 'paragraph' || paragraph.getAttribute('omiBlockId') !== BLOCK_ID ||
      paragraph.getAttribute('omiSectionId') !== SECTION_ID) fail();
  let text = '';
  for (const child of paragraph.toArray()) {
    if (!(child instanceof Y.XmlText)) fail();
    for (const part of child.toDelta()) {
      if (typeof part.insert !== 'string' || (part.attributes && Object.keys(part.attributes).length)) fail();
      text += part.insert;
    }
  }
  const update = Y.encodeStateAsUpdate(document), vector = Y.encodeStateVector(document);
  if (!update.length || update.length > 1024 * 1024 || !vector.length || vector.length > 4096 ||
      text.length > 4096) fail();
  // Yjs may retain a locally deleted item for undo while another replica
  // has garbage-collected its contents. Compare the canonical deletion
  // ranges separately; full update bytes remain available for owner/server
  // evidence and must not be substituted by a vector or deletion digest.
  const deletions = [...Y.decodeUpdate(update).ds.clients]
    .sort(([a], [b]) => a - b)
    .map(([client, ranges]) => [client, ranges.map(({ clock, len }) => [clock, len])]);
  return { update: Array.from(update), vector: Array.from(vector), deletions, text,
    rootIds, blockIds: [BLOCK_ID] };
}

export function captureMountedYjsState(paragraph) {
  const editor = paragraph?.closest('.ProseMirror')?.editor;
  const extension = editor?.extensionManager.extensions.find(item => item.name === 'collaboration');
  return captureYjsState(extension?.options.fragment?.doc);
}

/** Matches the build profile's canonical JSON, with no identity hash supplied
 * by the browser: the parent independently hashes these captured bytes. */
export function canonicalJson(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value === 'object') return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  throw new Error('LCC_BROWSER_INVALID_CANONICAL_INPUT');
}
