import type { Tree, SyntaxNode } from '@lezer/common';
import type { SourceUnit } from '../../editor/codeDocument';
import { typePackages, packageLanguages } from '../../../scripts/code-tools/project-lsp/packages.mjs';
import { grammarReference, resolveReference, type Reference } from './checks/dependencies';
import { discoveryLimit, importExpressions, importResolver, type Site } from './checks/importDiscovery';
import { fileIndex, scripts } from './checks/project';
import { streamReferences } from './checks/streamReferences';
import { sqlIncludes } from './checks/sqlIncludes';
import type { ApiSymbols } from './apiSymbols';

type Binding = { original: string; local: string; reexport: boolean };
type Import = Reference & { bindings?: Binding[] };
export type ApiImports = { refs: Import[]; computed: Site[]; exports: Binding[] };
type Target = { path: string; line: number };
export type ApiResolution = {
  from: number;
  subject: string;
  state:
    | 'module'
    | 'declaration'
    | 'ambiguous'
    | 'unresolved'
    | 'runtime'
    | 'possible'
    | 'inactive'
    | 'pinned'
    | 'missing'
    | 'invalid';
  targets: Target[];
};

function bindings(node: SyntaxNode, source: string, python: boolean) {
  const reexport = node.name === 'ExportDeclaration';
  const group = python ? node : node.getChild(reexport ? 'ExportGroup' : 'ImportGroup');
  const results: Binding[] = [];
  const defaultName = !python && !reexport && node.getChild('VariableDefinition');
  if (defaultName && node.firstChild?.nextSibling?.from === defaultName.from)
    results.push({ original: 'default', local: source.slice(defaultName.from, defaultName.to), reexport: false });
  if (!group) {
    if (reexport && node.getChild('Star') && !node.getChild('as'))
      results.push({ original: '*', local: '*', reexport });
    return results;
  }
  let reading = !python;
  for (let n = group.firstChild; n; n = n.nextSibling) {
    if (python && n.name === 'import') {
      reading = true;
      continue;
    }
    if (!reading || !['VariableName', 'VariableDefinition', 'TypeName', 'TypeDefinition'].includes(n.name)) continue;
    const original = source.slice(n.from, n.to);
    const alias: SyntaxNode | null = n.nextSibling?.name === 'as' ? n.nextSibling.nextSibling : null;
    results.push({ original, local: alias ? source.slice(alias.from, alias.to) : original, reexport });
    if (alias) n = alias;
    if (results.length > 128) throw Error('API binding limit');
  }
  return results;
}

// Read references from the same parsed tree as the declaration index. Never
// ask a package manager, a filesystem or a network service during indexing.
export function apiImports(file: SourceUnit, tree: Tree): ApiImports {
  const { language, source } = file,
    js = scripts.includes(language);
  const refs: Import[] = [],
    exports: Binding[] = [];
  function collect(ref: Import) {
    if (refs.length >= 256) throw Error('API dependency limit');
    refs.push(ref);
  }
  tree.iterate({
    enter(n) {
      if (js && (n.name === 'ImportDeclaration' || n.name === 'ExportDeclaration')) {
        const value = n.node.getChild('String');
        if (!value) {
          if (n.name === 'ExportDeclaration') {
            const group = bindings(n.node, source, false);
            const isDefault = n.node.getChild('default');
            const declared =
              n.node.getChild('FunctionDeclaration') ??
              n.node.getChild('ClassDeclaration') ??
              n.node.getChild('VariableDeclaration') ??
              n.node.getChild('InterfaceDeclaration') ??
              n.node.getChild('TypeAliasDeclaration') ??
              n.node.getChild('EnumDeclaration');
            const id =
              declared?.getChild('VariableDefinition') ??
              declared?.getChild('TypeDefinition') ??
              n.node.getChild('VariableName');
            if (id) {
              const original = source.slice(id.from, id.to);
              group.push({ original, local: isDefault ? 'default' : original, reexport: true });
            }
            exports.push(...group);
            if (exports.length > 4096) throw Error('API export limit');
          }
          return;
        }
        const name = source.slice(value.from + 1, value.to - 1);
        collect({ from: value.from, to: value.to, name, kind: 'script', bindings: bindings(n.node, source, false) });
      } else if (language === 'python' && n.name === 'ImportStatement' && n.node.firstChild?.name === 'from') {
        grammarReference(language, n, source, ref =>
          collect({ ...ref, bindings: ref.pythonBinding ? [] : bindings(n.node, source, true) })
        );
      } else if (
        language === 'c' ||
        language === 'cpp' ||
        language === 'rust' ||
        language === 'php' ||
        language === 'python' ||
        language === 'html' ||
        language === 'css'
      )
        grammarReference(language, n, source, collect);
    },
  });
  streamReferences(file, collect);
  if (language === 'sql') sqlIncludes(source, collect);
  const sites = importExpressions(file, tree, new Set(refs.map(ref => ref.from)));
  if (sites.length > discoveryLimit) throw Error('API computed import limit');
  return {
    exports,
    refs: refs.filter(ref => !sites.some(site => site.module === ref.from)),
    computed: sites.filter(site => !refs.some(ref => ref.from >= site.from && ref.to <= site.to)),
  };
}

export function resolveApi(files: SourceUnit[], reports: ApiSymbols[]) {
  const index = fileIndex(files),
    discover = importResolver(files, index);
  const active = new Map<string, string>(),
    excluded = new Set<string>();
  const result = files.map(() => [] as ApiResolution[]);
  let budget = 16384;
  function record(i: number, from: number, subject: string, state: ApiResolution['state'], targets: Target[] = []) {
    if ((budget -= 1 + targets.length) < 0) throw Error('API resolution limit');
    result[i]!.push({ from, subject, state, targets });
  }
  for (const lang of packageLanguages) {
    const packages = typePackages(lang, files);
    for (const [path, pin] of packages.libraries) active.set(path, pin.id + '@' + pin.version);
    for (const path of packages.excluded) excluded.add(path);
    const lock = index.lookup('omi.lock.json')[0];
    if (lock === undefined) continue;
    if (packages.invalid) record(lock, 0, lang + ' type packages', 'invalid');
    for (const pin of packages.missing) record(lock, 0, lang + ' ' + pin, 'missing');
  }
  for (const file of files) {
    if (!file.name.startsWith('vendor/')) continue;
    if (scripts.includes(file.language)) {
      const pin = [...(index.pins?.values() ?? [])].find(p => file.name.startsWith(p.path.slice(0, -'index'.length)));
      if (pin) active.set(file.name, pin.name + '@' + pin.version);
      else excluded.add(file.name);
    } else if (file.language === 'python') {
      const path = index.pythonPath(file.name),
        pin = path && index.pythonPin(path);
      if (pin) active.set(file.name, pin.name + '@' + pin.version);
      else excluded.add(file.name);
    }
  }
  const modules = files.map((file, i) => {
    const targets = new Set<number>(),
      aliases = new Map<string, { name: string; ids: number[]; reexport: boolean }[]>();
    const pin = active.get(file.name);
    if (pin) record(i, 0, pin, 'pinned');
    if (excluded.has(file.name)) {
      record(i, 0, 'vendor copy', 'inactive');
      return { targets, aliases };
    }
    const imports = reports[i]!.imports;
    function link(from: number, ids: number[], state: ApiResolution['state'], subject: string) {
      const allowed = ids.filter(j => !excluded.has(files[j]!.name));
      if (allowed.length !== ids.length) state = 'inactive';
      if (state === 'module') for (const id of allowed) targets.add(id);
      record(
        i,
        from,
        subject,
        state,
        allowed.map(id => ({ path: files[id]!.name, line: 1 }))
      );
      return state === 'module' ? allowed : [];
    }
    for (const ref of imports?.refs ?? []) {
      const ids = resolveReference(index, file.language, ref, file.name);
      const resolved = link(
        ref.from,
        ids,
        ids.length > 1 ? 'ambiguous' : ids.length ? 'module' : 'unresolved',
        'import ' + ref.name.slice(0, 255)
      );
      for (const binding of ref.bindings ?? []) {
        const rows = aliases.get(binding.local) ?? [];
        rows.push({ name: binding.original, ids: resolved, reexport: binding.reexport });
        aliases.set(binding.local, rows);
      }
    }
    for (const site of imports?.computed ?? []) {
      const found = discover(i, site);
      const state =
        found?.state === 'resolved'
          ? 'module'
          : found?.state === 'possible'
            ? 'possible'
            : found?.state === 'runtime'
              ? 'runtime'
              : 'unresolved';
      // Do not copy arbitrary computed strings or loader arguments into docs.
      link(site.from, found?.targets ?? [], state, site.package ? 'package' : 'computed import');
    }
    return { targets, aliases };
  });
  const projections = reports.map(() => new Map<string, Target[]>());
  const declarations = reports.map((report, i) => {
    const byName = new Map<string, Target[]>();
    for (const entry of report.entries) {
      if (excluded.has(files[i]!.name)) continue;
      const destination = entry.projectedBy ? projections[i]! : byName;
      const targets = destination.get(entry.name) ?? [];
      targets.push({ path: files[i]!.name, line: entry.line });
      destination.set(entry.name, targets);
    }
    return byName;
  });
  // Follow explicit aliases and re-exports only. Never resolve a name merely
  // because an unrelated file has a declaration with the same spelling.
  function lookup(start: number, name: string) {
    const pending = [{ id: start, name, imported: false }],
      seen = new Set<string>(),
      hits: Target[] = [];
    let uncertain = false;
    while (pending.length) {
      const item = pending.pop()!,
        key = item.id + ' ' + item.imported + ' ' + item.name;
      if (seen.has(key)) continue;
      if (seen.size >= 128 || pending.length > 256) throw Error('API re-export limit');
      seen.add(key);
      const needsExport = item.imported && scripts.includes(files[item.id]!.language);
      const aliases = modules[item.id]!.aliases;
      const local = !needsExport && declarations[item.id]!.get(item.name);
      if (local) hits.push(...local);
      if (needsExport) {
        const exported = reports[item.id]!.imports?.exports.filter(binding => binding.local === item.name);
        if (exported?.length) {
          for (const row of exported) pending.push({ id: item.id, name: row.original, imported: false });
          continue;
        }
      }
      const bindings = aliases.get(item.name)?.filter(binding => !needsExport || binding.reexport);
      const candidates = bindings?.length ? bindings : !local && item.name !== 'default' ? aliases.get('*') : undefined;
      for (const binding of candidates ?? []) {
        if (!binding.ids.length) uncertain = true;
        for (const id of binding.ids)
          pending.push({ id, name: binding.name === '*' ? item.name : binding.name, imported: true });
      }
    }
    return { hits, uncertain };
  }
  for (const [i, report] of reports.entries()) {
    if (excluded.has(files[i]!.name)) continue;
    for (const ref of report.imports?.refs ?? [])
      for (const binding of ref.bindings ?? []) {
        if (binding.local === '*') continue;
        const { hits, uncertain } = lookup(i, binding.local);
        record(
          i,
          ref.from,
          binding.local + ' ← ' + binding.original,
          hits.length > 1 ? 'ambiguous' : hits.length ? (uncertain ? 'possible' : 'declaration') : 'unresolved',
          hits
        );
      }
    for (const site of report.sites ?? []) {
      if (site.kind === 'definition' && site.names.length === 1) continue;
      for (const name of site.names.length ? site.names : ['']) {
        const hits = site.kind === 'reference' && name ? lookup(i, name).hits : [];
        if (site.kind === 'reference' && name) hits.push(...(projections[i]!.get(name) ?? []));
        if (site.kind === 'reference' && name && !hits.length)
          for (const j of modules[i]!.targets) {
            hits.push(...(declarations[j]!.get(name) ?? []), ...(projections[j]!.get(name) ?? []));
          }
        record(
          i,
          site.from,
          site.mechanism + (name ? ' → ' + name : ''),
          !name
            ? 'runtime'
            : hits.length > 1
              ? 'ambiguous'
              : site.kind === 'definition' || hits.length
                ? 'possible'
                : 'unresolved',
          hits
        );
      }
    }
  }
  return result.map(rows => rows.sort((a, b) => a.from - b.from));
}
