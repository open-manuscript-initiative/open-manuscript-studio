import { sha256HexSync } from '../../model/stateDigest';

function digest(value: unknown) {
  return sha256HexSync(new TextEncoder().encode(JSON.stringify(value)));
}

// A viewer's choice is private to this device. Never write it into a shared
// editor transaction, revision, or exported document.
export function comparisonPreference(user: string | null, manuscript: string, block: string, kind: string,
  current: string[][], headerRows: number, commonWidth: number) {
  const name = 'omi.comparison.v1.' + digest([user, manuscript, block, kind]);
  // Reject changed headings rather than silently matching an unrelated field.
  const signature = (columns: number[]) =>
    digest(current.slice(0, headerRows).map(row => columns.map(c => row[c])));
  return {
    read(): { columns: number[]; unavailable?: boolean } {
      try {
        const raw = localStorage.getItem(name);
        if (!raw) return { columns: [] };
        const { columns, headings } = JSON.parse(raw);
        if (Array.isArray(columns) && columns.length && columns.length <= commonWidth &&
          columns.every(c => Number.isInteger(c) && c >= 0 && c < commonWidth) &&
          new Set(columns).size === columns.length && headings === signature(columns)) return { columns };
        return { columns: [], unavailable: true };
      } catch { return { columns: [], unavailable: true }; }
    },
    save(columns: number[]) {
      try {
        if (columns.length) localStorage.setItem(name, JSON.stringify({ columns, headings: signature(columns) }));
        else localStorage.removeItem(name);
        return true;
      } catch { return false; }
    },
  };
}
