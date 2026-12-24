import { parse } from 'sqlite3-parser';

// Use parser offsets so comments and quoted semicolons cannot move EXPLAIN
// to the wrong statement. Run setup in the same disposable database.
export function planSql(sources: string[]) {
  return sources.map((source, i) => {
    const parsed = parse(source);
    if (parsed.status !== 'ok') throw new Error('Invalid SQLite statement');
    const commands = parsed.root.cmds;
    const entry = i === sources.length - 1;
    const setup = entry ? commands.slice(0, -1) : commands;
    if (setup.some(cmd => cmd.type === 'InsertStmt' ? !!cmd.returning?.length :
      !['CreateTableStmt', 'CreateIndexStmt', 'CreateViewStmt'].includes(cmd.type))) {
      throw new Error('Only CREATE TABLE, CREATE INDEX, CREATE VIEW and INSERT without RETURNING may precede the query');
    }
    if (!entry) return source;
    const query = commands.at(-1);
    if (query?.type !== 'SelectStmt' || !/^(?:SELECT|WITH)\b/i.test(source.slice(query.span.offset))) {
      throw new Error('Expected a final SELECT or WITH query');
    }
    return source.slice(0, query.span.offset) + 'EXPLAIN QUERY PLAN ' + source.slice(query.span.offset);
  });
}
