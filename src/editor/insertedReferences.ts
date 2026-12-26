import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { CitationClusterCreation } from '../model/citationClusters';
import type { OmiBibliographicRecord, OmiManuscript } from '../types/omi';

export type ImportedReferences = { groups: CitationClusterCreation[]; records: OmiBibliographicRecord[] };

// Records belong to the reusable library. Undo removes occurrences. On
// redo, recover their last semantic values only from the same history atom.
export class InsertedReferences {
  private removed = new WeakMap<Node, CitationClusterCreation>();

  read(tr: Transaction, manuscript: OmiManuscript): ImportedReferences | undefined {
    const inserted = tr.getMeta('omiInsertedReferences') as ImportedReferences | undefined;
    if (inserted) return inserted;
    if (!isHistoryTransaction(tr)) return;
    const citations = new Map(manuscript.citations.map(item => [item.id, item]));
    const clusters = new Map(manuscript.citationClusters?.map(item => [item.id, item]));
    tr.before.descendants(node => {
      if (node.type.name !== 'omiCitation') return;
      this.removed.delete(node);
      const cluster = clusters.get(node.attrs.clusterId);
      if (!cluster || cluster.anchorId !== node.attrs.anchorId) return;
      const items = cluster.citationIds.map(id => citations.get(id));
      if (items.every(c => c !== undefined)) this.removed.set(node, { cluster, citations: items });
    });
    const groups: CitationClusterCreation[] = [];
    tr.doc.descendants(node => {
      if (node.type.name !== 'omiCitation') return;
      const group = this.removed.get(node);
      if (group && !clusters.has(group.cluster.id)) groups.push(group);
      this.removed.delete(node);
    });
    if (groups.length) return { records: [], groups };
  }
}
