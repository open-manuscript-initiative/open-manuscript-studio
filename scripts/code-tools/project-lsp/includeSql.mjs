import { posix } from 'node:path';

export function includeSql(db, files) {
  const selected = new Map(files.map(file => [file.name, file.source]));
  const visiting = new Set(), done = new Set();
  function visit(path) {
    if (done.has(path)) return;
    if (visiting.has(path) || !selected.has(path)) throw Error('Invalid include');
    visiting.add(path);
    const sql = selected.get(path);
    for (const line of sql.split('\n')) {
      if (line.trim() && !line.trimStart().startsWith('--')) break;
      const include = /^\s*--\s*omi:include\s+(.+?)\s*$/i.exec(line);
      if (include) visit(posix.join(posix.dirname(path), include[1]));
    }
    visiting.delete(path);
    done.add(path);
    if (path !== files[0].name) db.exec(sql);
  }
  visit(files[0].name);
}
