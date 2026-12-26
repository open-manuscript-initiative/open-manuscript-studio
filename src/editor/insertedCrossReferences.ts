import { crossMembers, noteCrossAnchors } from '../model/crossReferences';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { ImportedLinks } from '../model/latexCrossReferences';
import type { OmiNamedAnchor } from '../model/namedAnchors';
import type { OmiCrossReference, OmiManuscript } from '../types/omi';

export type LinkChanges = ImportedLinks & { removed?: string[] };

// History replays the original nodes without the initial transaction metadata.
// Keep semantic data only for those exact nodes, never for copied attributes.
export class InsertedCrossReferences {
  private readonly references = new WeakMap<Node, OmiCrossReference[]>();
  private readonly labels = new WeakMap<Node, OmiNamedAnchor>();

  read(tr: Transaction, manuscript: OmiManuscript): LinkChanges | undefined {
    const inserted = tr.getMeta('omiInsertedCrossReferences') as ImportedLinks | undefined;
    if (!inserted && !isHistoryTransaction(tr)) return;
    const items = new Map(manuscript.crossReferences?.map(r => [r.id, r]));
    const targets = new Map(manuscript.namedAnchors?.filter(a => a.source?.format === 'latex').map(a => [a.targetId, a]));
    const changes: LinkChanges = { namedAnchors: [], crossReferences: [], removed: [] };
    const id = (node: Node) => node.type.name === 'heading' ? node.attrs.omiSectionId : node.attrs.omiBlockId;
    tr.before.forEach(node => {
      const label = targets.get(id(node));
      if (label) this.labels.set(node, label);
    });
    const nested = new Map(manuscript.annotations?.map(note => [note.id, noteCrossAnchors(note)]));
    tr.before.descendants(node => {
      const anchors = node.type.name === 'omiCrossReference' ? crossMembers(node.attrs) :
        node.type.name === 'omiNote' ? nested.get(node.attrs.noteId) :
        node.type.name === 'omiVisualBlock' && Array.isArray(node.attrs.omiVisual?.latexLinks) ?
          node.attrs.omiVisual.latexLinks.flatMap((link: { attrs: Node['attrs'] }) => crossMembers(link.attrs)) : undefined;
      if (!anchors?.length) return;
      const found: OmiCrossReference[] = [];
      for (const anchor of anchors) {
        const item = items.get(anchor.crossReferenceId);
        if (item && item.anchorId === anchor.anchorId) found.push(item);
      }
      this.references.set(node, found);
    });
    if (inserted) return inserted;
    const after = new Set<string>();
    tr.doc.forEach(node => {
      after.add(id(node));
      const label = this.labels.get(node);
      if (label && !targets.has(label.targetId)) changes.namedAnchors.push(label);
      this.labels.delete(node);
    });
    tr.before.forEach(node => {
      const label = targets.get(id(node));
      if (label && !after.has(label.targetId)) changes.removed!.push(label.id);
    });
    tr.doc.descendants(node => {
      for (const item of this.references.get(node) ?? []) {
        const current = items.get(item.id);
        if (!current || current.targetId !== item.targetId || current.displayStyle !== item.displayStyle) {
          changes.crossReferences.push(item);
        }
      }
      this.references.delete(node);
    });
    if (changes.namedAnchors.length || changes.crossReferences.length || changes.removed!.length) return changes;
  }
}
