import * as Y from 'yjs';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { projectFileName, runDigest, sourceDigest, sourceLanguage } from '../../editor/codeDocument';
import { OMI_VISUAL_NODE } from '../../editor/continuousManuscriptDocument';
import type { DataVisual } from '../../model/refreshVisualData';
import { restoredResult, type CheckedResult, type Proposal } from './publicationResults';

export interface SharedResultsSession {
  actor: string;
  document: Y.Doc;
  provider: Pick<HocuspocusProvider, 'synced' | 'isAuthenticated' | 'authorizedScope' | 'hasUnsyncedChanges'>;
  roots: string[];
  mayWrite: () => boolean;
}

export type ApplyOutcome = 'applied' | 'changed' | 'unconfirmed' | 'tooLarge';

export function sharedWritable(session: SharedResultsSession) {
  const { provider, document } = session;
  return !document.isDestroyed && session.mayWrite() && provider.isAuthenticated &&
    provider.authorizedScope === 'read-write' && provider.synced;
}

// The local replica reflects an optimistic update even if the transport
// disconnects before acknowledging it. Keep later exports and package uploads
// from treating that replica as a confirmed shared revision.
const outstanding = new WeakSet<Y.Doc>();
export function sharedRefreshPending({ document, provider }: Pick<SharedResultsSession, 'document' | 'provider'>) {
  if (!outstanding.has(document)) return false;
  if (!provider.synced || !provider.isAuthenticated || provider.hasUnsyncedChanges) return true;
  outstanding.delete(document);
  return false;
}

type Node = Y.XmlElement<{ omiBlockId: string; omiSourceName: string; language: string; omiVisual: DataVisual }>;

// Resolve the live objects, including studies with no mounted editor. Never
// create a missing root or infer a target from a cell value, title or position.
function resolveTargets({ document, roots }: SharedResultsSession, items: CheckedResult[]) {
  const nodes = new Map<string, Node | null>();
  for (const root of roots) {
    if (!document.share.has(root)) return;
    for (const child of document.getXmlFragment(root).toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const node = child as unknown as Node;
      const id = node.getAttribute('omiBlockId');
      if (id) nodes.set(id, nodes.has(id) ? null : node);
    }
  }
  const targets = new Map<string, Node>();
  const verified = new Set<string>();
  for (const item of items) {
    const target = nodes.get(item.id);
    if (!item.source || target?.nodeName !== OMI_VISUAL_NODE || targets.has(item.id)
      || JSON.stringify(target.getAttribute('omiVisual')) !== JSON.stringify(item.data)) return;
    targets.set(item.id, target);
    if (verified.has(item.source.id)) continue;
    const project = item.source.project;
    if (project && project.length !== [...nodes.values()].filter(node =>
      node?.nodeName === 'codeBlock' && node.getAttribute('language') !== 'output').length) return;
    for (const expected of project ?? [{ id: item.source.id, language: item.source.language,
      source: item.source.text, name: item.source.name }]) {
      const source = nodes.get(expected.id);
      if (source?.nodeName !== 'codeBlock') return;
      const language = sourceLanguage(source.getAttribute('language'));
      const raw = source.getAttribute('omiSourceName');
      if (language !== expected.language || (project &&
        projectFileName(typeof raw === 'string' ? raw : 'source', language) !== expected.name)) return;
      let text = '';
      for (const part of source.toArray()) {
        if (!(part instanceof Y.XmlText)) return;
        for (const run of part.toDelta()) {
          if (typeof run.insert !== 'string') return;
          text += run.insert;
        }
      }
      if (text !== expected.source || (expected.id === item.source.id && sourceDigest(language, text) !== item.source.digest)) return;
    }
    verified.add(item.source.id);
  }
  return targets;
}

export function watchSharedResults(session: SharedResultsSession) {
  const { document, provider } = session;
  const origin = Symbol('linked-result-refresh');
  let changed = false;
  let disposed = false;
  function observe(_update: Uint8Array, from: unknown) {
    if (from !== origin) changed = true;
  }
  document.on('update', observe);
  async function write(proposals: Proposal[], stillOwner: () => boolean, restoring = false): Promise<ApplyOutcome> {
    const current = () => !disposed && !changed && stillOwner() && sharedWritable(session);
    if (!current() || !proposals.length || provider.hasUnsyncedChanges) return 'changed';
    const targets = resolveTargets(session, proposals.map(plan => plan.item));
    if (!targets) return 'changed';
    const updates = new Map<Node, DataVisual>();
    // Leave room for Yjs metadata below the 8 MiB collaboration frame limit.
    // Never truncate individual histories to make a large batch fit.
    const encoder = new TextEncoder();
    let remaining = 7 * 1024 * 1024;
    for (const plan of proposals) {
      const node = targets.get(plan.item.id);
      if (!node || !('next' in plan) || plan.next.kind !== plan.item.data.kind ||
          plan.next.sourceCodeBlockId !== plan.item.source?.id ||
          (!restoring && (!plan.item.source || plan.next.sourceCodeDigest !== runDigest(plan.item.source.digest, plan.next.sourceCodeInputs, plan.item.source.project)))) return 'changed';
      remaining -= encoder.encode(JSON.stringify(plan.next)).byteLength;
      if (remaining < 0) return 'tooLarge';
      updates.set(node, structuredClone(plan.next));
    }
    // Yjs transactions do not roll back. All validation and cloning must be
    // complete before the first write. One update covers every study root.
    if (!current() || provider.hasUnsyncedChanges) return 'changed';
    outstanding.add(document);
    document.transact(() => {
      for (const [node, data] of updates) node.setAttribute('omiVisual', data);
    }, origin);

    // Hocuspocus decrements its outstanding counter only for accepted
    // updates. Do not retry or publish from an unacknowledged local replica.
    const deadline = Date.now() + 10_000;
    while (current() && provider.hasUnsyncedChanges && Date.now() < deadline) {
      await new Promise<void>(resolve => { setTimeout(resolve, 50); });
    }
    if (!current() || provider.hasUnsyncedChanges) return 'unconfirmed';
    for (const [node, data] of updates) {
      if (JSON.stringify(node.getAttribute('omiVisual')) !== JSON.stringify(data)) return 'unconfirmed';
    }
    outstanding.delete(document);
    return 'applied';
  }
  return {
    current: () => !changed && !disposed && !document.isDestroyed,
    dispose() {
      disposed = true;
      document.off('update', observe);
    },
    apply: (plans: Proposal[], stillOwner: () => boolean) => write(plans, stillOwner),
    async restore(item: CheckedResult, index: number, stillOwner: () => boolean): Promise<ApplyOutcome> {
      // Only a snapshot from this exact live result may carry an older digest.
      const next = restoredResult(item.data, index, session.actor);
      return next ? write([{ item, next }], stillOwner, true) : 'changed';
    },
  };
}
