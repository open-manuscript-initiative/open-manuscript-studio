import lua from 'luaparse';
import type { RunPlan } from './plan';
import { script } from './guestModules';
import { traceScript } from './trace';
import { coverageLimit } from './protocol';

// Measurements stay out of stdout and are advisory. A guest can disable its
// trace hook, so this is not evidence that untrusted code passed a review.
export function coverageSession(plan: RunPlan) {
  const marker = '@cov:' + crypto.randomUUID().slice(0, 8) + ':';
  const files = [plan.entry, ...plan.modules];
  const rows = files.map(file => ({ name: file.name, lines: new Map<number, boolean>(),
    end: file.source.split('\n').length }));
  let count = 0;
  let incomplete = false;
  function site(index: number, line: number, hit = false) {
    const row = rows[index];
    if (!row || !Number.isInteger(line) || line < 1 || line > row.end) return;
    if (!row.lines.has(line)) {
      if (count >= coverageLimit) { incomplete = true; return; }
      count++;
      row.lines.set(line, hit);
    } else if (hit) row.lines.set(line, true);
  }
  function hit(index: number, line: number) {
    if (rows[index]?.lines.has(line)) site(index, line, true);
  }
  function instrument(file: RunPlan['entry'], index: number) {
    if (file.language === 'json') return file;
    const js = { ...file, source: script(file), language: 'javascript' as const };
    return { ...js, source: traceScript(js, index, [], line => site(index, line)) };
  }
  if (plan.entry.language === 'lua') {
    files.forEach((file, index) => {
      try {
        lua.parse(file.source, { luaVersion: '5.3', locations: true, comments: false, onCreateNode(node) {
          if (node.type.endsWith('Statement') || node.type === 'FunctionDeclaration') {
            site(index, (node as typeof node & { loc: { start: { line: number } } }).loc.start.line);
          }
        } });
      } catch { incomplete = true; }
    });
  }
  const decoder = new TextDecoder();
  return {
    hit, marker,
    javascript: () => ({ ...plan, entry: instrument(plan.entry, 0), modules: plan.modules.map((file, i) => instrument(file, i + 1)) }),
    record(data: Uint8Array) {
      if (data.length > 48) return false;
      const text = decoder.decode(data);
      if (!text.startsWith(marker)) return false;
      const match = /^(\d+):(-?\d+)$/.exec(text.slice(marker.length));
      if (!match) return false;
      const index = Number(match[1]), line = Number(match[2]);
      if (plan.entry.language === 'python') site(index, Math.abs(line), line > 0);
      else hit(index, line);
      return true;
    },
    finish: () => incomplete ? undefined : rows.filter(row => row.lines.size).map(({ name, lines }) => ({
      name, lines: [...lines].map(([n, executed]) => executed ? n : -n),
    })),
  };
}

export type Coverage = ReturnType<typeof coverageSession>;

export const pythonCoverage = (marker: string) => `
import os
_cov_files = {name:i for i, name in enumerate([entry] + [path for path, _ in modules.values()])}
def _cov_sites(code, found):
    for start, end, line in code.co_lines():
        if line and start and start < end: found.add(line)
    for child in code.co_consts:
        if isinstance(child, types.CodeType): _cov_sites(child, found)
for _path, _text in [(entry, source), *modules.values()]:
    _lines = set()
    _cov_sites(compile(_text, _path, "exec"), _lines)
    for _n in _lines:
        os.write(2, f"${marker}{_cov_files[_path]}:{-_n}".encode())
_cov_seen = set()
def _cov_trace(frame, event, arg):
    index = _cov_files.get(frame.f_code.co_filename)
    if index is None: return None
    if event == "line":
        line = frame.f_lineno
        if (index, line) not in _cov_seen:
            _cov_seen.add((index, line))
            os.write(2, f"${marker}{index}:{line}".encode())
    return _cov_trace
sys.settrace(_cov_trace)
`;

export const luaCoverage = (marker: string) => `
  local seen = {}
  debug.sethook(function(_, line)
    local file = sources[debug.getinfo(2, "S").source]
    if not file then return end
    local message = "${marker}" .. file .. ":" .. line
    if not seen[message] then
      seen[message] = true
      io.stderr:write(message)
      io.stderr:flush()
    end
  end, "l")
`;
