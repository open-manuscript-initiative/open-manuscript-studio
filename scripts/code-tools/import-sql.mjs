// Separate process with the disposable project as cwd, including for ATTACH.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { includeSql } from './project-lsp/includeSql.mjs';

const { files, fn } = JSON.parse(readFileSync('.imports.json', 'utf8'));
const db = new DatabaseSync(':memory:', { allowExtension: false });
try {
  includeSql(db, files);
  db.function(fn, (id, value) => {
    if (typeof value === 'string') process.stderr.write('\n' + fn + ':' + id + ':' + value + '\n');
    return value;
  });
  // Observe the request but keep native extensions disabled.
  db.function('load_extension', { varargs: true }, () => { throw Error('Disabled'); });
  db.exec(files[0].source);
} catch { process.exitCode = 1; }
finally { db.close(); }
