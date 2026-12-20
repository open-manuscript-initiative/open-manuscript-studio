import { parse } from '@babel/parser';
import type { Node } from '@babel/types';
import { script } from './guestModules';
import type { RunPlan } from './plan';
import type { ProjectFile } from '../checks/project';
import type { Timing, Measurements } from './measurements';
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

// All clocks and memory readings belong to the worker. Guest events are advisory.
// Durations are inclusive. Limit events and stack size even if the guest spoofs them.
export function measure() {
  const started = performance.now();
  const marker = '@time:' + crypto.randomUUID().slice(0, 8) + ':';
  const rows = new Map<string, Timing>();
  const stack: { row: Timing; start: number }[] = [];
  let bytes = 0, events = 0, truncated = false;
  function event(file: string, line: number, name: string) {
    if (truncated) return;
    if (++events > 100000 || stack.length > 1024) { truncated = true; return; }
    if (line === 0) {
      const current = stack.pop();
      if (current) current.row.ms += performance.now() - current.start;
      return;
    }
    const key = JSON.stringify([file, line, name]);
    let row = rows.get(key);
    if (!row) {
      if (rows.size >= 1000) { truncated = true; return; }
      row = { file, line, name, calls: 0, ms: 0 };
      rows.set(key, row);
    }
    row.calls++;
    stack.push({ row, start: performance.now() });
  }
  const sites: [string, number, string][] = [];
  function instrument(file: ProjectFile) {
    if (file.language === 'json') return file;
    const source = script(file);
    const tree = parse(source, { sourceType: 'unambiguous', attachComment: false });
    const patches: { at: number; text: string }[] = [];
    function visit(node: Node, parent?: Node) {
      if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression' ||
          node.type === 'ObjectMethod' || node.type === 'ClassMethod') {
        if (!node.async && !node.generator && node.loc) {
          const block = node.body.type === 'BlockStatement' ? node.body : undefined;
          const name = ('id' in node && node.id?.name) || ('key' in node && node.key.type === 'Identifier' && node.key.name) ||
            (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier' && parent.id.name) || 'λ';
          const id = sites.push([file.name, node.loc.start.line, name.slice(0, 96)]);
          const at = block ? block.directives.at(-1)?.end ?? block.start! + 1 : source.lastIndexOf('=>', node.body.start!) + 2;
          patches.push({ at, text: (block ? ';' : '{') + 'globalThis.__omiClock(' + id + ');try{' + (block ? '' : 'return (') });
          patches.push({ at: block ? block.end! - 1 : node.end!, text: (block ? '' : ');') + '}finally{globalThis.__omiClock(0)}' + (block ? '' : '}') });
        }
      }
      for (const child of Object.values(node)) {
        const take = (n: unknown) => { if (n && typeof n === 'object' && 'type' in n && typeof n.type === 'string') visit(n as Node, node); };
        if (Array.isArray(child)) child.forEach(take); else take(child);
      }
    }
    visit(tree);
    let cursor = 0, text = '';
    for (const patch of patches.sort((a, b) => a.at - b.at)) {
      text += source.slice(cursor, patch.at) + patch.text;
      cursor = patch.at;
    }
    return { ...file, language: 'javascript' as const, source: text + source.slice(cursor) };
  }
  const decoder = new TextDecoder();
  return {
    marker,
    javascript: (plan: RunPlan) => ({ ...plan, entry: instrument(plan.entry), modules: plan.modules.map(instrument) }),
    tick(id: number) {
      const site = sites[id - 1];
      if (site) event(...site);
      else if (id === 0) event('', 0, '');
    },
    record(data: Uint8Array) {
      if (data.length > 2048) return false;
      const text = decoder.decode(data);
      if (!text.startsWith(marker)) return false;
      const payload = text.slice(marker.length);
      if (!payload) event('', 0, '');
      else {
        const match = /^(\d+)\t([^\t]+)\t(.*)$/u.exec(payload);
        if (match && positive(Number(match[1]))) event(match[2]!.slice(0, 512), Number(match[1]), match[3]!.slice(0, 96));
      }
      return true;
    },
    memory(n: number) { bytes = n; },
    finish(): Measurements | undefined {
      if (!bytes) return;
      return { bytes, ms: performance.now() - started, truncated: truncated || !!stack.length || rows.size > 20,
        functions: [...rows.values()].sort((a, b) => b.ms - a.ms).slice(0, 20) };
    },
  };
}

export const pythonTiming = (marker: string) => String.raw`
import os
_paths = {entry, *(pair[0] for pair in modules.values())}
def _measure(frame, event, arg):
    code = frame.f_code
    if code.co_filename not in _paths or code.co_name == '<module>': return
    if event == 'call':
        os.write(2, ('${marker}%d\t%s\t%s' % (code.co_firstlineno,code.co_filename,code.co_name[:96])).encode())
    elif event == 'return': os.write(2,b'${marker}')
sys.setprofile(_measure)
`;

export const luaTiming = (marker: string) => String.raw`
  debug.sethook(function(event)
    local f = debug.getinfo(2,"nS")
    if event == 'tail call' then
      io.stderr:write("${marker}")
      io.stderr:flush()
    end
    if not sources[f.source] or f.linedefined <= 0 then return end
    local message = ""
    if event ~= "return" then
      message = tostring(f.linedefined).."\t"..f.source:sub(2).."\t"..(f.name or "?")
    end
    io.stderr:write("${marker}"..message)
    io.stderr:flush()
  end,"cr")
`;
