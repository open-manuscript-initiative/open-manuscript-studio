import type { Node } from '@tiptap/pm/model';
import { sha256HexSync } from '../../model/stateDigest';

// Existing semantic block identities survive native OMI save/restore and
// reordering. Never bind to a position or a text search result.
export type NativeParagraph = { id: string; pos: number; text: string; content: string; digest: string };
const cachedParagraphs = new WeakMap<Node,Omit<NativeParagraph,'pos'>>();
export function nativeParagraphs(doc: Node): NativeParagraph[] {
  const counts = new Map<string, number>();
  doc.forEach(node => {
    const id = node.attrs.omiBlockId;
    if (typeof id === 'string') counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  const result: NativeParagraph[] = [];
  doc.forEach((node, pos) => {
    const id = node.attrs.omiBlockId;
    if (node.type.name !== 'paragraph' || typeof id !== 'string' || !id || id.length > 256 ||
        /[\p{Cc}\p{Cf}]/u.test(id) || counts.get(id) !== 1 || !node.content.size) return;
    // Include inline semantic marks and inline objects, not changing layout,
    // offsets, section numbers or other derived paragraph attributes.
    let cached = cachedParagraphs.get(node);
    if (!cached) {
      const content = JSON.stringify(node.content.toJSON());
      if (new TextEncoder().encode(content).length > 256 * 1024) return;
      cached = { id, text: node.textContent, content, digest: sha256HexSync(new TextEncoder().encode(content)) };
      cachedParagraphs.set(node,cached);
    }
    result.push({ ...cached, pos });
  });
  return result;
}

export const nativeDocumentationFile = 'omi-manuscript-paragraphs.json';
export function nativeDocumentationBundle(paragraphs: NativeParagraph[], ids: string[]) {
  const rows = [...new Set(ids)].sort().map(id => {
    const matches = paragraphs.filter(paragraph => paragraph.id === id);
    if (matches.length !== 1) throw Error('Missing native paragraph');
    const { text, content, digest } = matches[0]!;
    return { id, text, content: JSON.parse(content) as unknown, sha256: digest };
  });
  const text = JSON.stringify({ format: 'omi-native-documentation/1', paragraphs: rows }, null, 2) + '\n';
  if (new TextEncoder().encode(text).length > 256 * 1024) throw Error('Native documentation exceeds limit');
  return text;
}
