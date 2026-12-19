import { diff3Merge } from 'node-diff3';

export type Conflict = { ours: string | null; ancestor: string | null; theirs: string | null };
export type Part = string | Conflict;
export type MergeFile = { path: string; ours: string | null; theirs: string | null;
  ancestor: string | null; parts: Part[]; theirsSha?: string };
export type Answers = Map<Conflict, string | null>;

const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Absence is distinct from an empty file. Never infer a rename or silently
// resolve a delete/edit conflict. Keep line terminators, including the last one.
export function reconcile(ours: string | null, ancestor: string | null, theirs: string | null): Part[] {
  if (ours === theirs || theirs === ancestor) return ours === null ? [] : [ours];
  if (ours === ancestor) return theirs === null ? [] : [theirs];
  const whole = [{ ours, ancestor, theirs }];
  if (ours === null || ancestor === null || theirs === null) return whole;
  const [a, o, b] = [ours, ancestor, theirs].map(lines);
  // Bound the worst-case LCS cost for repeated lines on the UI thread.
  if ((a!.length + b!.length) * o!.length > 500000 || a!.length + b!.length + o!.length > 5000) return whole;
  const parts: Part[] = [];
  for (const region of diff3Merge(a!, o!, b!)) {
    if (region.ok) parts.push(region.ok.join(''));
    else if (region.conflict) {
      const { a, o, b } = region.conflict;
      parts.push({ ours: a.join(''), ancestor: o.join(''), theirs: b.join('') });
    }
  }
  return parts;
}

export function assembled(file: MergeFile, answers: Answers): string | null | undefined {
  if (!file.parts.length) return null;
  let text = '';
  for (const part of file.parts) {
    if (typeof part === 'string') { text += part; continue; }
    const choice = answers.get(part);
    if (choice === undefined) return;
    if (choice === null) return file.parts.length === 1 && (part.ours === null || part.theirs === null) ? null : undefined;
    text += choice;
    // The conflict editor replaces complete lines. Keep the following context
    // on its own line even if the last line was typed without pressing Enter.
    if (choice && !choice.endsWith('\n') && part !== file.parts.at(-1)) {
      text += [part.ours, part.theirs, part.ancestor].some(s => s?.endsWith('\r\n')) ? '\r\n' : '\n';
    }
  }
  return text;
}
