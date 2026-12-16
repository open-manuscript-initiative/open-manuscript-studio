import { overlaps } from './matching';
import type { LineCandidate, LinePosition } from './lineMatching';

export interface Choice {
  candidate: LineCandidate;
  text: string;
  before: 'space' | 'join' | 'gap';
  status: 'pending' | 'include' | 'skip';
}

export function propose(candidate: LineCandidate): Choice {
  return { candidate, text: singleLine(candidate.key.literal), before: 'space', status: 'pending' };
}

export const singleLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, ' ');

export function conflict(choices: Choice[], current: number) {
  return choices.findIndex((other, index) => index !== current && other.status === 'include' &&
    overlaps(other.candidate.box, choices[current].candidate.box));
}

export function composeLine(choices: Choice[]) {
  let text = '';
  for (const choice of choices) {
    if (choice.status !== 'include') continue;
    if (text) text += choice.before === 'gap' ? ' […] ' : choice.before === 'space' ? ' ' : '';
    text += choice.text.trim();
  }
  return text;
}

export function startDraft(positions: LinePosition[], rtl: boolean) {
  const ordered = rtl ? [...positions].reverse() : positions;
  return { ordered, current: 0, choices: ordered.map(p => propose(p.alternatives[0])) };
}
