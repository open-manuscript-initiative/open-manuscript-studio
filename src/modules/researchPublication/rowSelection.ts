import { publicationLimits } from './review';

// Matches are the complete filtered source list, in source order. Tables keep
// the user's earlier selection order. Chart series must follow source order.
export function rowBatch(rows: { id: string }[], selected: string[], matches: { id: string }[], chart: boolean) {
  const chosen = new Set(selected);
  const matching = new Set(matches.map(row => row.id));
  const additions = matches.filter(row => !chosen.has(row.id)).map(row => row.id);
  const remaining = selected.filter(id => !matching.has(id));
  const exceedsLimit = selected.length + additions.length > publicationLimits.rows;
  const added = exceedsLimit || !additions.length ? undefined : chart
    ? rows.filter(row => chosen.has(row.id) || matching.has(row.id)).map(row => row.id)
    : [...selected, ...additions];
  return { added, removed: remaining.length < selected.length ? remaining : undefined, exceedsLimit };
}
