import type { OmiCrossReference, OmiCrossReferenceTargetKind } from '../types/omi';
import type { OmiNamedAnchor } from './namedAnchors';
import { crossMembers, createCrossReference } from './crossReferences';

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
    const original = anchor.source?.originalName;
    // Duplicate project names can have a display-only " (2)" suffix.
    const key = labelKey.test(anchor.name) ? anchor.name : original;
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

export const referencePattern = /\\(?:ref|eqref|autoref|nameref|[cC]ref)\b/;

export function readCrossReference(text: string, from: number, block: string, index: CrossIndex) {
  const pattern = /\\(ref|eqref|autoref|nameref|[cC]ref)[ \t]*\{([a-zA-Z0-9:._/,\- \t]{1,2048})\}/y;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return;
  const command = match[1]!, keys = match[2]!.split(',').map(key => key.trim());
  const clever = command === 'cref' || command === 'Cref';
  if (keys.length > (clever ? 64 : 1) || !keys.every(key => labelKey.test(key))) throw Error('reference arguments');
  const items = keys.map(key => {
    const target = index.targets.get(key);
    if (!target || (command === 'eqref' && target.kind !== 'equation')) {
      if (index.unresolved.size < 2000) index.unresolved.add(key);
      throw Error('unresolved LaTeX target');
    }
    return createCrossReference({ targetId: target.id, targetKind: target.kind, sourceBlockId: block,
      displayStyle: command === 'nameref' ? 'title' : clever || command === 'autoref' ? 'label-number' : 'number' });
  });
  const item = items[0]!;
  const attrs = { crossReferenceId: item.id, anchorId: item.anchorId, label: keys.join(', '), omiLatexCommand: command,
    ...(items.length > 1 && { omiLatexMembers: items.slice(1).map(member => ({ crossReferenceId: member.id, anchorId: member.anchorId })) }) };
  return { items, attrs, to: pattern.lastIndex };
}

// A grouped cleveref command has one inline position, with independently
// addressable semantic destinations in the same order as its arguments.
export function crossReferenceSource(attrs: Record<string, unknown>, block: string, index: CrossIndex, original = false) {
  const members = crossMembers(attrs);
  if (!members.length) return;
  const keys: string[] = [];
  let command: string | undefined;
  for (const member of members) {
    const ref = index.occurrences.get(member.crossReferenceId);
    if (!ref || ref.anchorId !== member.anchorId || ref.sourceBlockId !== block || ref.wordField) return;
    const key = index.keys.get(ref.targetId);
    if (!key || !labelKey.test(key) || index.targets.get(key)?.kind !== ref.targetKind) return;
    const variant = attrs.omiLatexCommand;
    const current = ref.displayStyle === 'title' ? 'nameref' :
      ref.displayStyle === 'label-number' ? (variant === 'cref' || variant === 'Cref' ? variant : 'autoref') :
      ref.displayStyle === 'number' ? (ref.targetKind === 'equation' && variant !== 'ref' ? 'eqref' : 'ref') : undefined;
    if (!current || (members.length > 1 && current !== 'cref' && current !== 'Cref')) return;
    command = current;
    keys.push(original ? index.originals.get(ref.targetId) ?? key : key);
  }
  const names = keys.join(',');
  if (names.length <= 2048) return '\\' + command + '{' + names + '}';
}
