import { singleLine } from './lineDraft';
import type { Mode, PartSample } from './lineParts';
import { MIN_SIMILARITY, overlaps, specimenScorer } from './matching';
import type { PageInfo, Reading, SpecimenKind } from './model';

export interface Evidence {
  key: Reading;
  similarity: number;
  examples: number;
  corrections: number;
  pairs: number;
  rank: number;
}
interface Candidate { key: Reading; similarity: number }
export interface Prediction {
  choices: Evidence[];
  suggestion?: Evidence;
}
export interface Fragment {
  sample?: PartSample;
  kind: SpecimenKind;
  verified?: Reading;
  treatment?: 'gap' | 'ignore';
}

const form = (literal: string, variant?: string) => JSON.stringify([literal, variant]);
const gap = '[…]';
const DRAFT_MINIMUM = 86;
const MINIMUM_LEAD = 4;
const sameSource = (a: Reading, b: Reading) => a.page === b.page && overlaps(a.box, b.box);

// Never count a second crop of the same inscription as corroboration.
// Limit the influence of frequent forms and very common formulae.
function addSource(sources: Reading[], reading: Reading, limit: number) {
  if (sources.length < limit && !sources.some(s => sameSource(reading, s))) sources.push(reading);
}

// Derive the language evidence anew from the project. Reopening or removing
// a verified line takes it out of the model without maintaining a second store.
export function wordPairs(pages: PageInfo[], page: string, lineId: string, hand: string) {
  const pairs = new Map<string, number>();
  for (const leaf of pages) for (const row of leaf.lines ?? []) {
    if (!row.verified || row.hand.trim() !== hand.trim() || (page === leaf.sha256 && row.id === lineId)) continue;
    const tokens = row.text.trim().split(/\s+/);
    const seen = new Set<string>();
    for (let i = 1; i < tokens.length; i++) {
      const left = tokens[i - 1], right = tokens[i];
      if (left.includes(gap) || right.includes(gap)) continue;
      const pair = left + ' ' + right;
      if (!seen.has(pair)) pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
      seen.add(pair);
    }
  }
  return pairs;
}

// Group by diplomatic reading and variant. A correction only counts against
// the original form for crops visually close to the corrected example.
export function visualEvidence(readings: Reading[], page: string, hand: string, kind: SpecimenKind, current: PartSample) {
  const matches: Candidate[] = [];
  const rejected = new Set<string>();
  const score = specimenScorer(current.sample);
  const name = hand.trim();
  for (const key of readings) {
    if (key.hand !== name || key.kind !== kind) continue;
    if (key.page === page && overlaps(key.box, current.box)) {
      if (key.status === 'rejected' && key.proposal?.kind === kind)
        rejected.add(form(key.proposal.text, key.proposal.variant));
      continue;
    }
    if (key.status !== 'verified' || !key.sample || key.literal.includes(gap)) continue;
    const similarity = score(key.sample);
    if (similarity >= MIN_SIMILARITY) matches.push({ key, similarity });
  }
  const groups = new Map<string, Candidate & { sources: Reading[] }>();
  const corrections = new Map<string, Reading[]>();
  for (const match of matches.sort((a, b) => b.similarity - a.similarity)) {
    const { key, similarity } = match;
    const id = form(key.literal, key.variant);
    if (rejected.has(id)) continue;
    const group = groups.get(id) ?? { ...match, sources: [] };
    if (similarity >= group.similarity - 6) addSource(group.sources, key, 3);
    groups.set(id, group);
    const prior = key.proposal;
    if (prior && prior.kind === kind && prior.text !== key.literal && similarity >= DRAFT_MINIMUM) {
      const original = form(prior.text, prior.variant);
      const sources = corrections.get(original) ?? [];
      addSource(sources, key, 2);
      corrections.set(original, sources);
    }
  }
  const evidence: Evidence[] = [];
  for (const [id, { key, similarity, sources }] of groups) {
    const examples = sources.length, corrected = corrections.get(id)?.length ?? 0;
    evidence.push({ key, similarity, examples, corrections: corrected, pairs: 0,
      rank: similarity + 2 * (examples - 1) - 4 * corrected });
  }
  return evidence;
}

// A ranking bonus is never reported as image similarity. Compare the next
// different spelling before limiting the list, even if several variants tie.
export function predict(evidence: Evidence[], pairs?: Map<string, number>, left?: string, right?: string): Prediction {
  const ranked = evidence.map(item => {
    if (!pairs || item.key.kind !== 'word') return item;
    const word = item.key.literal;
    const count = (left ? pairs.get(left + ' ' + word) ?? 0 : 0) + (right ? pairs.get(word + ' ' + right) ?? 0 : 0);
    return count ? { ...item, pairs: count, rank: item.rank + Math.min(6, 3 + count) } : item;
  }).sort((a, b) => b.rank - a.rank || b.similarity - a.similarity);
  const best = ranked[0], rival = ranked.find(item => item.key.literal !== best.key.literal);
  const clear = best && best.similarity >= DRAFT_MINIMUM && best.rank >= DRAFT_MINIMUM &&
    (!rival || best.rank - rival.rank >= MINIMUM_LEAD);
  const choices = ranked.slice(0, 3);
  if (!clear && rival && !choices.includes(rival)) choices[2] = rival;
  return { choices, suggestion: clear ? best : undefined };
}

export interface DraftPart extends Prediction { text: string; verified: boolean; ignored: boolean; index: number }
export interface AdaptiveDraft { parts: DraftPart[]; text: string; proposed: number }

// Only confirmed neighbours can tip a close visual match. Neither generated
// words nor unresolved parts can seed a later prediction.
export function readPart(fragments: Fragment[], index: number, readings: Reading[], page: string,
  hand: string, pairs: Map<string, number>, rtl: boolean): Prediction {
  const { kind, sample, verified } = fragments[index];
  if (!sample || verified) return { choices: [] };
  function neighbour(i: number) {
    const r = fragments[i]?.verified;
    if (r?.kind === 'word' && r.status === 'verified' && r.hand === hand.trim() &&
        fragments[i].kind === 'word' && !/\s/.test(r.literal)) return r.literal;
  }
  const step = rtl ? -1 : 1;
  return predict(visualEvidence(readings, page, hand, kind, sample), pairs, neighbour(index - step), neighbour(index + step));
}

export async function previewDraft(fragments: Fragment[], readings: Reading[], page: string, hand: string,
  pairs: Map<string, number>, rtl: boolean, mode: Mode, signal: AbortSignal): Promise<AdaptiveDraft> {
  const parts: DraftPart[] = [];
  let proposed = 0, start = performance.now();
  for (const [index, fragment] of fragments.entries()) {
    signal.throwIfAborted();
    const prediction = readPart(fragments, index, readings, page, hand, pairs, rtl);
    const reviewed = fragment.verified;
    const accepted = reviewed?.status === 'verified' && reviewed.hand === hand.trim() && reviewed.kind === fragment.kind;
    const ignored = !accepted && fragment.treatment === 'ignore';
    const guess = !fragment.treatment && prediction.suggestion;
    if (guess && !accepted) proposed++;
    const text = accepted ? reviewed.literal : guess ? guess.key.literal : gap;
    parts.push({ ...prediction, text: singleLine(text), verified: accepted, ignored, index });
    if (performance.now() - start > 8) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      start = performance.now();
    }
  }
  signal.throwIfAborted();
  if (rtl) parts.reverse();
  return { parts, proposed, text: parts.filter(p => !p.ignored).map(p => p.text).join(mode === 'word' ? ' ' : '') };
}
