/** Tracks native history chronology without copying documents.
 * Group entries require independently verified native event boundaries.
 * Legacy single-owner routing must never execute a subset of a group. */
export function createVolumeHistoryJournal<Owner extends object>() {
  type Member = { readonly owner: Owner; readonly depth: number };
  type Entry = readonly Member[];
  const undo: Entry[] = [], redo: Entry[] = [];
  const depths = new Map<Owner, number>();
  function reset() { undo.length = 0; redo.length = 0; depths.clear(); }
  function recordGroup(members: readonly Member[]): boolean {
    if (!members.length || new Set(members.map(member => member.owner)).size !== members.length
      || members.some(member => !Number.isSafeInteger(member.depth)
        || member.depth < 1 || depths.get(member.owner) !== member.depth - 1)) {
      reset(); return false;
    }
    const entry = Object.freeze(members.map(member => Object.freeze({ ...member })));
    undo.push(entry); redo.length = 0;
    for (const member of entry) depths.set(member.owner, member.depth);
    return true;
  }
  function peekGroup(kind: 'undo' | 'redo', readDepth: (owner: Owner) => number | null): Entry | null {
    const entry = (kind === 'undo' ? undo : redo).at(-1);
    if (!entry || entry.some(member => {
      const expected = member.depth - (kind === 'redo' ? 1 : 0);
      return depths.get(member.owner) !== expected || readDepth(member.owner) !== expected;
    })) return null;
    return entry;
  }
  function commitGroup(kind: 'undo' | 'redo', members: readonly Member[]): boolean {
    const from = kind === 'undo' ? undo : redo, to = kind === 'undo' ? redo : undo;
    const entry = from.at(-1);
    if (!entry || members.length !== entry.length || members.some((member, index) => {
      const expected = entry[index]!;
      return member.owner !== expected.owner || member.depth !== expected.depth - (kind === 'undo' ? 1 : 0)
        || depths.get(member.owner) !== expected.depth - (kind === 'redo' ? 1 : 0);
    })) { reset(); return false; }
    from.pop(); to.push(entry);
    for (const member of members) depths.set(member.owner, member.depth);
    return true;
  }
  return {
    register(owner: Owner, depth: number) {
      if (depths.has(owner) || !Number.isSafeInteger(depth) || depth < 0) return false;
      depths.set(owner, depth); return true;
    },
    unregister(owner: Owner) {
      if (depths.has(owner)) reset();
    },
    record(owner: Owner, depth: number, changed: boolean) {
      const previous = depths.get(owner);
      if (previous === undefined || !Number.isSafeInteger(depth) || depth < 0) return false;
      if (!changed && depth === previous) return true;
      if (!changed) { reset(); return false; }
      return recordGroup([{ owner, depth }]);
    },
    recordGroup,
    extendLatest(owner: Owner, depth: number): boolean {
      const latest = undo.at(-1);
      if (!latest || latest.length !== 1 || latest[0]!.owner !== owner || latest[0]!.depth !== depth
        || depths.get(owner) !== depth || redo.length) { reset(); return false; }
      return true;
    },
    peekGroup,
    peek(kind: 'undo' | 'redo', readDepth: (owner: Owner) => number | null): Owner | null {
      const entry = peekGroup(kind, readDepth);
      return entry?.length === 1 ? entry[0]!.owner : null;
    },
    commitGroup,
    commit(kind: 'undo' | 'redo', owner: Owner, depth: number): boolean {
      return commitGroup(kind, [{ owner, depth }]);
    },
    reset,
  };
}
