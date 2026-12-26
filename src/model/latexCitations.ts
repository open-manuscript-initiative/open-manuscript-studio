import { citationIdsFromAttributes, createCitationCluster } from './citationClusters';
import { renderCitationCluster } from './cslRendering';
import type { NoteBibliography } from './latexNoteBibliography';
import { readLatexCitation, citationLabel } from './latexNoteContent';
import type { OmiCitation } from '../types/omi';

// Store intent on the occurrence and the TeX command variant on the anchor.
// Rebuild arguments exclusively from live semantic data, never from a label.
export function readBodyCitation(text: string, from: number, block: string, library: NoteBibliography) {
  const part = readLatexCitation(text, from);
  if (!part) return;
  const items = part.keys.map((key, index) => {
    const target = library.targets.get(key);
    if (!target) throw Error('unresolved key');
    const page = index === part.keys.length - 1 && part.suffix;
    const locator = page && /^\d+(?:[-–]\d+)?$/.test(page)
      ? { type: /[-–]/.test(page) ? 'page-range' : 'page', value: page } : undefined;
    return { target, locator, prefix: index === 0 && part.prefix || undefined, suffix: !locator && page || undefined };
  });
  const group = createCitationCluster(items, block);
  const { cluster, citations } = group;
  if (['textcite', 'citet'].includes(part.command)) for (const citation of citations) citation.mode = 'narrative';
  const label = renderCitationCluster(citations, items.map(item => library.byId.get(item.target)!), library.bodyStyle, library.locale);
  const attrs = { citationId: cluster.citationIds[0], citationIds: cluster.citationIds, anchorId: cluster.anchorId,
    clusterId: cluster.id, label, omiLatexCommand: part.command };
  return { group, attrs, to: part.to };
}

export function bodyCitationSource(attrs: Record<string, unknown>, block: string, library?: NoteBibliography) {
  if (!library || !attrs.anchorId) return;
  const ids = citationIdsFromAttributes(attrs);
  if (!ids.length || ids.length > 64 || new Set(ids).size !== ids.length || attrs.citationId !== ids[0]) return;
  const keys: string[] = [];
  let first: OmiCitation | undefined, last: OmiCitation | undefined;
  for (const [i, id] of ids.entries()) {
    const item = library.occurrences.get(id);
    if (!item || item.anchorId !== attrs.anchorId || item.targetBlockId !== block || (item.clusterId ?? null) !== (attrs.clusterId ?? null) ||
        (i && item.prefix) || (i < ids.length - 1 && (item.locator || item.suffix)) || (item.suffix && item.locator)) return;
    const key = library.keys.get(item.target);
    if (!key || (item.locator && (!['page', 'page-range'].includes(item.locator.type) || !/^\d+(?:[-–]\d+)?$/.test(item.locator.value)))) return;
    if (/[[\]]/.test(item.prefix ?? '') || /[[\]]/.test(item.suffix ?? '')) return;
    keys.push(key);
    first ??= item;
    last = item;
  }
  const command = attrs.omiLatexCommand ?? (first?.mode === 'narrative' ? 'textcite' : 'cite');
  if (typeof command !== 'string' || !/^(?:cite|citep|citet|textcite|parencite|autocite)$/.test(command)) return;
  const post = last?.locator?.value || last?.suffix;
  const options = first?.prefix ? '[' + first.prefix + '][' + (post ?? '') + ']' : post ? '[' + post + ']' : '';
  const source = '\\' + command + options + '{' + keys.join(',') + '}';
  return citationLabel(source) ? source : undefined;
}
