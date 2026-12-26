import type { OmiCrossReference, OmiCrossReferenceTargetKind } from '../types/omi';
import type { OmiNamedAnchor } from './namedAnchors';
import { createCrossReference } from './crossReferences';

export type LatexDestination = { id: string; kind: OmiCrossReferenceTargetKind };
export type CrossData = { crossReferences?: readonly OmiCrossReference[]; namedAnchors?: readonly OmiNamedAnchor[] };
export type ImportedLinks = { crossReferences: OmiCrossReference[]; namedAnchors: OmiNamedAnchor[] };
export const labelKey = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,255}$/;

// Keep TeX names separate from the stable semantic IDs. Generated names
// are local to a public rendering and never contain internal identifiers.
export function crossIndex(data: CrossData = {}, destinations: LatexDestination[] = []) {
  const keys = new Map<string, string>();
  const targets = new Map<string, LatexDestination>();
  const occurrences = new Map(data.crossReferences?.map(r => [r.id, r]));
  const available = new Map(destinations.map(d => [d.id, d]));
  const preferred = new Map<string, string>();
  for (const anchor of data.namedAnchors ?? []) {
    const key = anchor.source?.originalName;
    if (anchor.source?.format === 'latex' && key && labelKey.test(key) && available.has(anchor.targetId)) {
      preferred.set(anchor.targetId, key);
    }
  }
  const wanted = new Set((data.crossReferences ?? []).map(r => r.targetId));
  const reserved = new Set(preferred.values());
  let counter = 0;
  for (const target of destinations) {
    let key = preferred.get(target.id);
    if (!key && !wanted.has(target.id)) continue;
    if (!key || targets.has(key)) {
      do { key = 'omi-' + target.kind + '-' + ++counter; } while (reserved.has(key));
    }
    keys.set(target.id, key);
    targets.set(key, target);
  }
  return { keys, targets, occurrences, originals: preferred, unresolved: new Set<string>() };
}
export type CrossIndex = ReturnType<typeof crossIndex>;

export function readCrossReference(text: string, from: number, block: string, index: CrossIndex) {
  const pattern = /\\(ref|eqref|autoref)[ \t]*\{([a-zA-Z0-9:._/-]{1,256})\}/y;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return;
  const command = match[1]!, key = match[2]!;
  const target = index.targets.get(key);
  if (!target || (command === 'eqref' && target.kind !== 'equation')) {
    if (index.unresolved.size < 2000) index.unresolved.add(key);
    throw Error('unresolved LaTeX target');
  }
  const item = createCrossReference({ targetId: target.id, targetKind: target.kind, sourceBlockId: block,
    displayStyle: command === 'autoref' ? 'label-number' : 'number' });
  const attrs = { crossReferenceId: item.id, anchorId: item.anchorId, label: key, omiLatexCommand: command };
  return { item, attrs, to: pattern.lastIndex };
}

export function crossReferenceSource(attrs: Record<string, unknown>, block: string, index: CrossIndex, original = false) {
  const ref = typeof attrs.crossReferenceId === 'string' && index.occurrences.get(attrs.crossReferenceId);
  if (!ref || !ref.anchorId || ref.anchorId !== attrs.anchorId || ref.sourceBlockId !== block || ref.wordField) return;
  const key = index.keys.get(ref.targetId);
  if (!key || !labelKey.test(key) || index.targets.get(key)?.kind !== ref.targetKind) return;
  if (ref.displayStyle !== 'number' && ref.displayStyle !== 'label-number') return;
  const command = ref.displayStyle === 'label-number' ? 'autoref' :
    ref.targetKind === 'equation' && attrs.omiLatexCommand !== 'ref' ? 'eqref' : 'ref';
  const name = original ? index.originals.get(ref.targetId) ?? key : key;
  return '\\' + command + '{' + name + '}';
}
