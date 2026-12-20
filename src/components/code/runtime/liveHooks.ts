// These programs run inside the isolated interpreters. Transfer only project
// locations, scalars and bounded snapshots. No live guest references cross
// the worker boundary. Keep conditions restricted to scalar locals.
export const liveJS = (paths: string[]) => String.raw`
((send, paths) => {
  delete globalThis.__pause;
  const known = new Set(paths);
  globalThis.__omiStep = (line, watches, index, throwing) => {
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
    const locals = [], objects = [], ancestors = new Set();
    let remaining = 48;
    function inspect(value, depth) {
      if (value === null || typeof value === "boolean" ||
          (typeof value === "number" && Math.abs(value) <= Number.MAX_SAFE_INTEGER)) return value;
      if (typeof value === "string") return value.length > 48 ? value.slice(0,45) + "..." : value;
      if (typeof value !== "object") return {kind:"other",items:[]};
      if (ancestors.has(value)) return {kind:"cycle",items:[]};
      const node = {kind:Array.isArray(value) ? "Array" : "Object",items:[]};
      if (depth >= 3 || remaining <= 0) return {...node,cut:true};
      ancestors.add(value);
      try {
        for (const key of Object.keys(value)) {
          if (node.items.length === 8 || remaining <= 0) { node.cut = true; break; }
          remaining--;
          const descriptor = Object.getOwnPropertyDescriptor(value,key);
          const child = descriptor && Object.hasOwn(descriptor,"value") ?
            inspect(descriptor.value, depth+1) : {kind:"accessor",items:[]};
          node.items.push([key.slice(0,48),child]);
        }
      } finally { ancestors.delete(value); }
      return node;
    }
    for (const [key, read] of watches) {
      try {
        const v = read();
        if (v === null || typeof v === "boolean" || (typeof v === "string" && v.length <= 128) ||
            (typeof v === "number" && Math.abs(v) <= Number.MAX_SAFE_INTEGER)) locals.push([key, v]);
        else if (v && typeof v === "object" && objects.length < 12 && remaining > 0) objects.push([key,inspect(v,0)]);
      } catch {}
    }
    const row = JSON.stringify({stack, locals, objects, exception: throwing ? "throw" : undefined});
    send("@omi:" + (row.length <= 32760 ? row : JSON.stringify({stack,locals})));
  };
})(globalThis.__pause, ${JSON.stringify(paths)});`;

export const livePython = (names: string[], exceptions = false) => String.raw`
import os
paths = {entry, *(pair[0] for pair in modules.values())}
priority = ${JSON.stringify(names)}
def snapshot(value, depth, ancestors, budget):
    t = type(value)
    if value is None or t is bool: return value
    if t is str: return value if len(value) <= 48 else value[:45] + "..."
    if (t is int or t is float) and abs(value) <= 9007199254740991: return value
    if id(value) in ancestors: return dict(kind="cycle",items=[])
    if t is dict or t is list or t is tuple:
        kind, data = t.__name__, value
    else:
        slot = type.__getattribute__(t, "__dict__").get("__dict__")
        if type(slot) is not types.GetSetDescriptorType: return dict(kind="other",items=[])
        data = slot.__get__(value, t)
        if type(data) is not dict: return dict(kind="other",items=[])
        kind = "instance"
    items = []
    node = dict(kind=kind,items=items)
    if depth >= 3 or not budget[0]:
        node["cut"] = True
        return node
    for k, v in (data.items() if type(data) is dict else enumerate(data)):
        if len(items) >= 8 or not budget[0]:
            node["cut"] = True
            break
        budget[0] -= 1
        key = k[:48] if type(k) is str else str(k) if type(k) is int and abs(k) <= 9007199254740991 else "..."
        items.append([key,snapshot(v,depth+1,ancestors | {id(value)},budget)])
    return node
def trace(frame, event, arg):
    if frame.f_code.co_filename not in paths:
        return None
    if event == "line" or (event == "exception" and ${exceptions ? 'True' : 'False'} and arg[2].tb_next is None):
        stack, values, objects, budget = [], [], [], [48]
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
            elif len(objects) < 12 and budget[0] and value is not ...:
                try:
                    node = snapshot(value,0,set(),budget)
                    if type(node) is dict and node["kind"] != "other": objects.append([key,node])
                except Exception: pass
            if len(values) >= 40: break
        row = dict(stack=stack, locals=values, objects=objects)
        if event == "exception": row["exception"] = arg[0].__name__[:96]
        encoded = json.dumps(row,separators=(",",":")).encode()
        if len(encoded) > 32760:
            del row["objects"]
            encoded = json.dumps(row,separators=(",",":")).encode()
        os.write(2, b"@omi:" + encoded)
    return trace
sys.settrace(trace)
`;

export const liveLua = (names: string[], exceptions = false) => String.raw`
  local function quote(s)
    return '"' .. s:gsub('[%z\1-\31"\\]', function(c)
      return string.format("\\u%04x", string.byte(c))
    end) .. '"'
  end
  local priority = {${names.map(name => JSON.stringify(name)).join(',')}}
  local function capture(event)
    local stack, vars, seen, objects, ancestors = {}, {}, {}, {}, {}
    local budget = 48
    local function inspect(v, depth)
      local t = type(v)
      if t == "string" then return quote(v:sub(1,48)) end
      if t == "boolean" or (t == "number" and math.abs(v) <= 9007199254740991) then return tostring(v) end
      if t ~= "table" then return '{"kind":"other","items":[]}' end
      if ancestors[v] then return '{"kind":"cycle","items":[]}' end
      if depth >= 3 or budget == 0 then return '{"kind":"table","items":[],"cut":true}' end
      local items,cut = {},""
      ancestors[v] = true
      for k,child in next,v do
        if #items >= 8 or budget == 0 then cut = ',"cut":true' break end
        budget = budget - 1
        local key = type(k) == "string" and k:sub(1,48) or type(k) == "number" and tostring(k) or "..."
        items[#items+1] = "["..quote(key)..","..inspect(child,depth+1).."]"
      end
      ancestors[v] = nil
      return '{"kind":"table","items":['..table.concat(items,",")..']'..cut..'}'
    end
    local function add(key, v)
      if key == "_ENV" or seen[key] or #key > 48 or #vars >= 40 or key:sub(1,1) == "(" then return end
      seen[key] = true
      local t, encoded = type(v)
      if t == "string" and #v <= 64 then encoded = quote(v)
      elseif t == "boolean" or (t == "number" and v >= -9007199254740991 and v <= 9007199254740991) then
        encoded = tostring(v)
      elseif t == "nil" then encoded = "null" end
      if t == "table" and #objects < 12 and budget > 0 then
        objects[#objects+1] = "["..quote(key)..","..inspect(v,0).."]"
      end
      if encoded then table.insert(vars, "["..quote(key)..","..encoded.."]") end
    end
    local current
    for level = 2, 128 do
      local info = debug.getinfo(level, "nSl")
      if not info or #stack >= 32 then break end
      if sources[info.source] and info.currentline > 0 then
        current = current or level
        table.insert(stack, '{"file":'..quote(info.source:sub(2))..',"line":'..info.currentline..
          ',"name":'..quote((info.name or info.what):sub(1,48))..'}')
      elseif level == 2 and event ~= "exception" then return end
    end
    if not current then return end
    local env, keys = {}, {}
    for i = 1, 256 do
      local key, v = debug.getlocal(current, i)
      if not key then break end
      env[key] = {v}
      table.insert(keys, key)
    end
    local fn = debug.getinfo(current, "f").func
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
    local head = '@omi:{"stack":['..table.concat(stack,",")..'],"locals":['..table.concat(vars,",")..']'
    if event == "exception" then head = head..',"exception":"Lua"' end
    local extra = ',"objects":['..table.concat(objects,",")..']'
    io.stderr:write(head..(#head + #extra < 32760 and extra or "")..'}')
    io.stderr:flush()
  end
  ${exceptions ? 'onFailure = capture' : ''}
  debug.sethook(capture, "l")
`;
