"""SQLite script runner. Keep the connection and transaction alive between stops."""
import json
import re
import sqlite3
import sys
from pathlib import Path

script = Path(sys.argv[1]).read_text("utf8")
start, statements, line = 0, [], 1
for end in [m.end() for m in re.finditer(";", script)] + [len(script)]:
    piece = script[start:end]
    if end < len(script) and not sqlite3.complete_statement(piece):
        continue
    prefix = re.match(r"(?:\s+|--[^\n]*|/\*[\s\S]*?\*/)*", piece)[0]
    if piece[len(prefix):].strip(";"):
        statements.append((line + prefix.count("\n"), piece))
    line += piece.count("\n")
    start = end
    if len(statements) > 8192:
        raise ValueError("Too many SQL statements")
print("SQL:" + json.dumps([pos for pos, _ in statements]), file=sys.stderr, flush=True)
connection = sqlite3.connect(":memory:", isolation_level=None)
previous = None
for i, (_, sql) in enumerate(statements):
    print(f"OMI:{i}:1\t{previous}\t{connection.total_changes}", file=sys.stderr, flush=True)
    if not sys.stdin.readline():
        break
    previous = None
    cursor = connection.execute(sql)
    for row in cursor:
        previous = json.dumps(dict(zip([c[0] for c in cursor.description], row)), default=str, ensure_ascii=False)[:512]
        print(previous, flush=True)
