import { lockName } from '../../../model/projectPackages';
import { analyze } from '../checks/analyze';
import { referenceKey, type Reference } from '../checks/dependencies';
import { fileIndex, fits, withinBudget, type ProjectFile } from '../checks/project';
import { validInputs, validProjectPath } from '../../../model/codeFiles';

export interface RunPlan {
  entry: ProjectFile;
  modules: ProjectFile[];
  bindings: Map<string, ProjectFile>;
  inputs: string[];
  commonJS: boolean;
  data?: Map<string, string>;
  pythonNames?: Map<string, string>;
}

// Entry first, dependency-first output. Only literal references reachable
// from this draft are eligible. No package lookup or filesystem fallback.
export function planRun(files: ProjectFile[]): RunPlan {
  if (!withinBudget(files)) throw new Error('Project exceeds the local run limit');
  const index = fileIndex(files);
  const entry = files[0]!;
  const script = ['javascript', 'typescript'].includes(entry.language);
  const python = entry.language === 'python';
  const data = new Map<string, string>();
  const pythonNames = new Map<string, string>();
  if (python && !index.pythonPins && files.some(f => f.name.startsWith('vendor/python/'))) {
    throw new Error('Invalid Python package lock: ' + lockName);
  }
  const bindings = new Map<string, ProjectFile>();
  const modules: ProjectFile[] = [];
  const done = new Set<number>();
  const visiting = new Set<number>();
  const inputs = new Set<string>();
  let commonJS = false;
  function visit(i: number) {
    if (done.has(i)) return;
    const file = files[i]!;
    if (index.lookup(file.name).length !== 1) throw new Error('Duplicate file name: ' + file.name);
    if (!fits(file.source) || file.source.includes('\0') || /[\p{Cc}\\]/u.test(file.name) || (file.name.includes('/') && !validProjectPath(file.name))) {
      throw new Error('Invalid or oversized project source: ' + file.name);
    }
    if (script ? !['javascript', 'typescript', 'json'].includes(file.language) : file.language !== entry.language) {
      throw new Error('Incompatible project module: ' + file.name);
    }
    const logical = python ? index.pythonPath(file.name) : file.name;
    if (!logical) throw new Error('Inactive Python package: ' + file.name);
    if (python) pythonNames.set(file.name, logical);
    visiting.add(i);
    const refs: Reference[] = [];
    if (file.language !== 'json') {
      const report = analyze(file, ref => refs.push(ref));
      if (report.truncated) throw new Error('Incomplete dependency scan: ' + file.name);
    }
    for (const ref of refs) {
      if (ref.typeOnly) continue;
      const key = referenceKey(logical, file.language, ref);
      if (!key) throw new Error(file.name + ':' + file.source.slice(0, ref.from).split('\n').length +
        ' — missing or external dependency: ' + ref.name);
      const pinned = python && index.pythonPin(key);
      if (pinned) inputs.add(lockName);
      const matches = script ? index.script(key) : python ? index.python(key) : index.lookup(key);
      const location = () => file.name + ':' + file.source.slice(0, ref.from).split('\n').length;
      if (matches.length > 1) throw new Error(location() + ' — ambiguous dependency: ' + key);
      if (ref.commonJS) commonJS = true;
      if (script && !key.startsWith('./')) inputs.add('./' + lockName);
      inputs.add(key);
      if (inputs.size > 512) throw new Error('Too many import names');
      if (!matches.length) {
        // The bundled Python and Lua runtimes also provide built-in modules.
        if (ref.kind === 'module' && !pinned) continue;
        throw new Error(location() + ' — missing or external dependency: ' + key);
      }
      const j = matches[0]!;
      if ((python || entry.language === 'r') && ref.kind === 'data') {
        const input = files[j]!;
        if (input.language !== 'json' || !fits(input.source)) throw new Error('Invalid data file: ' + key);
        try { JSON.parse(input.source); } catch { throw new Error('Invalid JSON: ' + key); }
        data.set(key, input.source);
        continue;
      }
      if (visiting.has(j)) {
        const path = [...visiting, j];
        const loop = path.slice(path.indexOf(j)).map(n => files[n]!.name).join(' → ');
        throw new Error(location() + ' — Circular dependency: ' + loop);
      }
      bindings.set(JSON.stringify([file.name, ref.name]), files[j]!);
      visit(j);
    }
    visiting.delete(i);
    done.add(i);
    if (i !== 0) modules.push(file);
  }
  visit(0);
  const keys = [...inputs].sort();
  if (!validInputs(keys)) throw new Error('Too many or oversized import names');
  return { entry, modules, bindings, inputs: keys, commonJS, ...(python && { pythonNames }), ...((python || entry.language === 'r') && { data }) };
}
