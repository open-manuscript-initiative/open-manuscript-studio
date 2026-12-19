// These programs run inside the isolated interpreters. Transfer only project
// locations and small primitive values, never objects or their representations.
export const liveJS = (paths: string[]) => String.raw`
((send, paths) => {
  delete globalThis.__pause;
  const known = new Set(paths);
  globalThis.__omiStep = (line, watches, index) => {
    const stack = [];
    for (const row of new Error().stack.split("\n").slice(1)) {
      const match = /^\s*at (.*?) \((.*):(\d+):\d+\)$/.exec(row);
      if (!match || !known.has(match[2])) continue;
      stack.push({name: match[1].slice(0,48), file: match[2], line: Number(match[3])});
      if (stack.length === 32) break;
    }
    const file = paths[index];
    if (stack[0]?.file === file) stack[0].line = line;
    else stack.unshift({name: "", file, line});
    const locals = [];
    for (const [key, read] of watches) {
      try {
        const v = read();
        if (v === null || typeof v === "boolean" || (typeof v === "string" && v.length <= 128) ||
            (typeof v === "number" && Math.abs(v) <= Number.MAX_SAFE_INTEGER)) locals.push([key, v]);
      } catch {}
    }
    send("@omi:" + JSON.stringify({stack, locals}));
  };
})(globalThis.__pause, ${JSON.stringify(paths)});`;

export const livePython = (names: string[]) => String.raw`
import os
paths = {entry, *(pair[0] for pair in modules.values())}
priority = ${JSON.stringify(names)}
def trace(frame, event, arg):
    if frame.f_code.co_filename not in paths:
        return None
    if event == "line":
        stack, values = [], []
        current = frame
        while current and len(stack) < 32:
            code = current.f_code
            if code.co_filename in paths:
                stack.append(dict(file=code.co_filename, line=current.f_lineno, name=code.co_name[:48]))
            current = current.f_back
        local = frame.f_locals
        for key in dict.fromkeys([*priority, *local]):
            if type(key) is not str or len(key) > 48 or key.startswith("__"): continue
            value = local[key] if key in local else frame.f_globals.get(key, ...)
            kind = type(value)
            if value is None or kind is bool or (kind is str and len(value) <= 64) or (
                (kind is int or kind is float) and abs(value) <= 9007199254740991):
                values.append([key, value])
            if len(values) >= 40: break
        os.write(2, b"@omi:" + json.dumps(dict(stack=stack, locals=values),separators=(",",":")).encode())
    return trace
sys.settrace(trace)
`;

export const liveLua = (names: string[]) => String.raw`
  local function quote(s)
    return '"' .. s:gsub('[%z\1-\31"\\]', function(c)
      return string.format("\\u%04x", string.byte(c))
    end) .. '"'
  end
  local priority = {${names.map(name => JSON.stringify(name)).join(',')}}
  debug.sethook(function(_, line)
    local stack, vars, seen = {}, {}, {}
    local function add(key, v)
      if seen[key] or #key > 48 or #vars >= 40 or key:sub(1,1) == "(" then return end
      seen[key] = true
      local t, encoded = type(v)
      if t == "string" and #v <= 64 then encoded = quote(v)
      elseif t == "boolean" or (t == "number" and v >= -9007199254740991 and v <= 9007199254740991) then
        encoded = tostring(v)
      elseif t == "nil" then encoded = "null" end
      if encoded then table.insert(vars, "["..quote(key)..","..encoded.."]") end
    end
    for level = 2, 128 do
      local info = debug.getinfo(level, "nSl")
      if not info or #stack >= 32 then break end
      if sources[info.source] and info.currentline > 0 then
        table.insert(stack, '{"file":'..quote(info.source:sub(2))..',"line":'..info.currentline..
          ',"name":'..quote((info.name or info.what):sub(1,48))..'}')
      elseif level == 2 then return end
    end
    local env, keys = {}, {}
    for i = 1, 256 do
      local key, v = debug.getlocal(2, i)
      if not key then break end
      env[key] = {v}
      table.insert(keys, key)
    end
    local fn = debug.getinfo(2, "f").func
    for i = 1, 256 do
      local key, v = debug.getupvalue(fn, i)
      if not key then break end
      if not env[key] then env[key] = {v} table.insert(keys, key) end
    end
    for _, key in ipairs(priority) do
      if env[key] then add(key, env[key][1])
      elseif rawget(_G, key) ~= nil then add(key, rawget(_G, key)) end
    end
    for _, key in ipairs(keys) do add(key, env[key][1]) end
    io.stderr:write('@omi:{"stack":['..table.concat(stack,",")..'],"locals":['..table.concat(vars,",")..']}')
    io.stderr:flush()
  end, "l")
`;
