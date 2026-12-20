import { EvalFlags, JSException, type QuickJS } from 'quickjs-wasi';
import { transform } from 'sucrase';
import type { ProjectFile } from '../checks/project';
import type { RunPlan } from './plan';

export function script(file: ProjectFile, common = false) {
  const { name, language, source } = file;
  try {
    if (language === 'json') {
      JSON.parse(source);
      return (common ? 'module.exports = ' : 'export default ') + 'JSON.parse(' + JSON.stringify(source) + ');';
    }
    const transforms: ('typescript' | 'imports')[] = [];
    if (language === 'typescript') transforms.push('typescript');
    if (common) transforms.push('imports');
    return transforms.length ? transform(source, { filePath: name, transforms }).code : source;
  } catch (error) {
    throw new Error(name + ': ' + (error instanceof Error ? error.message : 'Invalid module'), { cause: error });
  }
}

export function moduleLoader(plan: RunPlan) {
  const modules = new Map(plan.modules.map(file => [file.name, file]));
  return {
    normalize(base: string, key: string) {
      const file = plan.bindings.get(JSON.stringify([base, key]));
      if (!file) throw new Error('Unresolved project import: ' + key);
      return file.name;
    },
    load(name: string) {
      const file = modules.get(name);
      if (!file) throw new Error('Missing project module: ' + name);
      return script(file);
    },
  };
}

export function commonLoader(plan: RunPlan) {
  const keys = [...plan.bindings].map(([key, file]) => [key, file.name]);
  return `((factories, keys, entry) => {
      delete globalThis.__factories;
      const names = new Map(keys), cache = new Map();
      function require(from, specifier) {
        const key = JSON.stringify([from, specifier]);
        if (!names.has(key)) throw new Error('Unresolved project import: ' + key);
        return load(names.get(key));
      }
      function load(name) {
        if (cache.has(name)) return cache.get(name).exports;
        const module = { exports: {} };
        cache.set(name, module);
        factories[name](module, module.exports, key => require(name, key));
        return module.exports;
      }
      load(entry);
    })(__factories, ${JSON.stringify(keys)}, ${JSON.stringify(plan.entry.name)})`;
}

export async function runScript(vm: QuickJS, plan: RunPlan) {
  if (plan.commonJS) {
    // All factories, module objects and caches live inside QuickJS. No host
    // require, native functions or source evaluation in the browser realm.
    const factories = vm.evalCode('Object.create(null)');
    try {
      for (const file of [...plan.modules, plan.entry]) {
        const factory = vm.evalCode('(function(module,exports,require){' + script(file, true) + '\n})', file.name);
        vm.setProp(factories, file.name, factory);
        factory.dispose();
      }
      vm.setProp(vm.global, '__factories', factories);
    } finally { factories.dispose(); }
    vm.evalCode(commonLoader(plan), 'project.cjs').dispose();
    vm.executePendingJobs();
    return;
  }
  const promise = vm.evalCode(script(plan.entry), plan.entry.name, EvalFlags.TYPE_MODULE);
  try {
    vm.executePendingJobs();
    if (promise.promiseState === 0) throw new Error(plan.entry.name + ': unsettled module promise');
    const result = await vm.resolvePromise(promise);
    if ('error' in result) throw new JSException(result.error);
    result.value.dispose();
  } finally { promise.dispose(); }
}

// Transfer project text as data. The finder handles only explicitly supplied
// virtual modules. The isolated interpreter retains its bundled standard library.
export const pythonProject = (trace = '') => `
import importlib.util
entry, source, modules, argv, entry_path, datasets, cell_start = json.loads(sys.stdin.buffer.readline())
def project_data(name):
    if name not in datasets:
        raise KeyError("Use a literal project JSON path in omi.data()")
    return json.loads(datasets[name])
omi.data = project_data
sys.argv[1:] = argv
def parent(key):
    return "_omi_project" + ("." + key.rpartition(".")[0] if "." in key else "")
class ProjectLoader:
    def find_spec(self, fullname, path=None, target=None):
        key = fullname.removeprefix("_omi_project.")
        if key in modules:
            return importlib.util.spec_from_loader(fullname, self, origin=modules[key][0])
    def create_module(self, spec):
        return None
    def exec_module(self, module):
        key = module.__name__.removeprefix("_omi_project.")
        filename, text = modules[key]
        module.__file__ = filename
        module.__package__ = parent(key)
        sys.modules[key] = sys.modules["_omi_project." + key] = module
        exec(compile(text, filename, "exec"), module.__dict__)
package = types.ModuleType("_omi_project")
package.__path__ = []
sys.modules["_omi_project"] = package
for key in modules:
    if key in sys.modules or key in sys.builtin_module_names:
        raise ImportError("Reserved module name: " + key)
folders = set()
for filename in [entry_path] + [key.replace(".", "/") for key in modules]:
    parts = filename.split("/")[:-1]
    for depth in range(1, len(parts)+1):
        folders.add(".".join(parts[:depth]))
for name in sorted(folders):
    if name in modules or name in sys.modules or name in sys.builtin_module_names:
        raise ImportError("Reserved folder name: " + name)
    folder = types.ModuleType(name)
    folder.__path__ = []
    sys.modules[name] = sys.modules["_omi_project." + name] = folder
    setattr(sys.modules[parent(name)], name.rpartition(".")[2], folder)
sys.meta_path.insert(0, ProjectLoader())
sys.argv[0] = main.__file__ = entry
main.__package__ = parent(entry_path.replace("/", ".")[:-3])
${trace}
if cell_start:
    import contextlib, io
    class Discard(io.TextIOBase):
        def write(self, text):
            return len(text)
    lines = source.split("\\n")
    with contextlib.redirect_stdout(Discard()):
        exec(compile("\\n".join(lines[:cell_start]), entry, "exec"), main.__dict__)
    source = "\\n" * cell_start + "\\n".join(lines[cell_start:])
exec(compile(source, entry, "exec"), main.__dict__)
`;

export function pythonInput(plan: RunPlan, args: string[] = [], cellStart = 0) {
  const modules = Object.create(null) as Record<string, string[]>;
  for (const file of plan.modules) modules[(plan.pythonNames?.get(file.name) ?? file.name).replace(/\.py$/i, '').replaceAll('/', '.')] = [file.name, file.source];
  return JSON.stringify([plan.entry.name, plan.entry.source, modules, args, plan.pythonNames?.get(plan.entry.name) ?? plan.entry.name,
    Object.fromEntries(plan.data ?? []), cellStart]) + '\n';
}

// A byte-length framed stdin stream keeps filenames and bodies out of the
// bootstrap program, including quotes, Unicode and arbitrary newlines.
export function luaInput(plan: RunPlan, args: string[] = []) {
  const encoder = new TextEncoder();
  const pack = (value: string) => encoder.encode(value).length + '\n' + value;
  return pack(String(args.length)) + args.map(pack).join('') + [...plan.modules, plan.entry].map(file => pack(file.name) + pack(file.source)).join('') + '0\n';
}

export const luaProject = (trace = '') => String.raw`
local function read()
  local size = io.read("*l")
  if not size then return end
  if size == "0" then return "" end
  return assert(io.read(tonumber(size)))
end
local onFailure
local function report(message)
  if onFailure then
    debug.sethook()
    onFailure("exception")
  end
  io.stderr:write(debug.traceback(tostring(message), 2), "\n")
  io.stderr:flush()
end
local function run()
  local entry
  arg = {}
  for i = 1, tonumber(read()) do arg[i] = read() end
  local sources, position = {}, 0
  while true do
    local name = read()
    if not name or name == "" then break end
    arg[0] = name
    local body = read()
    local key = name:gsub("%.lua$", "")
    local function scopedRequire(path)
      if not path:match("^%.%./") and not path:match("^%./") then return require(path) end
      local parts = {}
      for segment in name:gmatch("([^/]+)/") do table.insert(parts, segment) end
      for segment in path:gmatch("[^/]+") do
        if segment == ".." then
          assert(#parts > 0, "Outside project")
          table.remove(parts)
        elseif segment ~= "." then table.insert(parts, segment) end
      end
      return require(table.concat(parts, "/"))
    end
    local env = setmetatable({require = scopedRequire}, {__index = _G, __newindex = _G})
    position = position + 1
    sources["@" .. name] = position
    entry = assert(load(body, "@" .. name, "t", env))
    package.preload[key] = entry
  end
  sources["@" .. arg[0]] = 0
  package.path, package.cpath = "", ""
  local original = require
  function require(key)
    local name = key:gsub("^%./", ""):gsub("%.lua$", "")
    if not package.preload[name] and not package.loaded[name] then error("Missing Lua module: " .. key) end
    return original(name)
  end
${trace}
  entry()
end
if not xpcall(run, report) then os.exit(1) end
`;
