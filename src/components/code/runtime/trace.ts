import { parse } from '@babel/parser';
import type { Node } from '@babel/types';
import type { ProjectFile } from '../checks/project';

// Instrument only statement lists, inside the worker. Do not insert statements
// into an unbraced if/loop, directive prologue, or a string literal.
export function traceScript(file: ProjectFile, index?: number, priority: string[] = [], cover?: (line: number) => void, exceptions = false) {
  const throws = new Set<number>();
  const { source, language } = file;
  const root = parse(source, { sourceType: 'unambiguous', attachComment: false,
    plugins: language === 'typescript' ? ['typescript'] : [] }).program;
  const sites = new Map<number, number>();
  const names = new Set<string>();
  const stack: Node[] = [root];
  function visit(child: unknown) {
    if (child && typeof child === 'object' && 'type' in child && typeof child.type === 'string') stack.push(child as Node);
  }
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'Program' || node.type === 'BlockStatement') {
      for (const statement of node.body) {
        if (exceptions && statement.start != null && statement.type === 'ThrowStatement') throws.add(statement.start);
        if (statement.start != null && statement.loc && !statement.type.startsWith('TS') &&
            statement.type !== 'ImportDeclaration') sites.set(statement.start, statement.loc.start.line);
      }
    }
    if (index !== undefined && node.type === 'ImportDeclaration' && node.importKind !== 'type') {
      for (const specifier of node.specifiers) {
        if (specifier.type !== 'ImportSpecifier' || specifier.importKind !== 'type') visitName(specifier.local);
      }
    }
    if (node.type === 'VariableDeclarator') visitName(node.id);
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression' || node.type === 'ClassMethod' || node.type === 'ObjectMethod') node.params.forEach(visitName);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit); else visit(child);
    }
  }
  function visitName(node: Node) {
    if (node.type === 'Identifier' && /^[$_\p{ID_Start}][$\p{ID_Continue}]{0,47}$/u.test(node.name) &&
        !['yield', 'await', 'arguments'].includes(node.name)) names.add(node.name);
  }
  const selected = new Set([...priority.filter(name => names.has(name)), ...names]);
  const watched = [...selected].slice(0, index === undefined ? 12 : 40).map(name => '[' + JSON.stringify(name) + ',()=>'+ name + ']').join(',');
  let cursor = 0;
  let script = '';
  for (const [offset, line] of [...sites].sort((a, b) => a[0] - b[0])) {
    script += source.slice(cursor, offset);
    if (cover) {
      cover(line);
      script += ';globalThis.__omiHit(' + index + ',' + line + ');';
    } else script += ';globalThis.__omiStep(' + line + ',[' + watched + '],' + (index ?? 0) + (throws.has(offset) ? ',true' : '') + ');';
    cursor = offset;
    if (script.length > 1024 * 1024) throw new RangeError('Debug trace too large');
  }
  return script + source.slice(cursor);
}

export const jsTrace = `
(() => {
  let count = 0;
  const log = print;
  delete globalThis.__pause;
  globalThis.__omiStep = (line, watches) => {
    if (++count > 200) return;
    const values = [];
    for (const [key, read] of watches) {
      try {
        const value = read();
        const text = value !== null && typeof value === "object" ? "[object]" :
          typeof value === "function" ? "[function]" : String(value).slice(0, 60);
        values.push(key + " = " + text);
      } catch {}
    }
    log("@omi:" + line + ":" + values.join(" · ").replace(/[\\r\\n]/g, " ").slice(0, 200));
  };
})();`;

export const pythonTrace = String.raw`
import os
steps = 0
def trace(frame, event, arg):
    global steps
    if frame.f_code.co_filename != entry or steps >= 200:
        return None
    if event == "line":
        steps += 1
        values = []
        for key, value in frame.f_locals.items():
            if key.startswith("__"): continue
            kind = type(value)
            text = repr(value[:60] if kind is str else value)[:60] if kind in (int, float, str, bool, type(None)) else "[" + kind.__name__ + "]"
            values.append(key + " = " + text)
            if len(values) >= 12: break
        row = "@omi:" + str(frame.f_lineno) + ":" + " · ".join(values)[:200]
        print(row)
    return trace
sys.settrace(trace)
`;

export const luaTrace = String.raw`
  local steps = 0
  local target = debug.getinfo(entry, "S").source
  debug.sethook(function(_, line)
    if debug.getinfo(2, "S").source ~= target then return end
    local vars = {}
    for i = 1, 12 do
      local key, value = debug.getlocal(2, i)
      if not key then break end
      if key:sub(1,1) ~= "(" then
        local kind = type(value)
        local text = (kind == "boolean" or kind == "number" or kind == "string") and tostring(value) or "[" .. kind .. "]"
        table.insert(vars, key .. " = " .. text:sub(1,60):gsub("[\r\n]", " "))
      end
    end
    local row = "@omi:" .. line .. ":" .. table.concat(vars, " · "):sub(1,200)
    print(row)
    steps = steps + 1
    if steps >= 200 then debug.sethook() end
  end, "l")
`;
