import type { GraphCopy } from './copy';
import type { GraphChange } from './mergeResearchGraph';

export function heading(change: GraphChange, t: GraphCopy) {
  const [field, ...path] = change.path;
  const labels = new Map(Object.entries({
    label: change.group === 'edges' ? t.relationLabel : t.name, givenName: t.given, familyName: t.family,
    birthDate: t.birth, birthPlace: t.birthPlace, deathDate: t.death, deathPlace: t.deathPlace,
    alternateNames: t.alternateNames, notes: t.notes, source: t.source, certainty: t.certainty,
    sex: t.sex, kind: t.relation, from: t.from, to: t.to, startDate: t.start, endDate: t.end,
    pedigree: t.pedigree, directed: t.directed, gephi: 'Gephi',
  }));
  if (!field) return t.mergeRecord;
  if (field === 'from' && path.length) return t.relationships;
  const parts = field === 'source' || field === 'alternateNames' ? path.map(k => Number(k) + 1) : path;
  return [labels.get(field) ?? field, ...parts].join(' · ');
}

export function display(value: unknown, t: GraphCopy) {
  if (value === undefined) return '∅ ' + t.mergeAbsent;
  if (value === '') return '“” ' + t.mergeEmpty;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}
