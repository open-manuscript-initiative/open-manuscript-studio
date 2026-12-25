import { typePackages } from '../../../../scripts/code-tools/project-lsp/packages.mjs';
import { callContext, infoContext, type Call } from './callContext';
import { declarations, type Declaration } from './callDeclarations';
import { builtins, literalMatches } from './functionCatalog';
import { fits, withinBudget } from './project';
import { signatureList, type Help, type SymbolRequest } from './symbols';

function score(item: Declaration, call: Call) {
  const { parameters } = item;
  const variadic = parameters.findIndex(p => p.includes('...') || /^(?:\*|params\s)/.test(p));
  const index = call.args.length - 1;
  let active = index < parameters.length ? index : -1;
  if (variadic >= 0 && index >= variadic) active = variadic;
  if (call.named) {
    const name = call.named.toLowerCase();
    const found = parameters.findIndex(p => p.split('=')[0]!.match(/[\p{ID_Continue}.]+/gu)?.some(id => id.toLowerCase() === name));
    if (found >= 0) active = found;
    else if (variadic < 0) active = -1;
  }
  let rank = active >= 0 || (!parameters.length && !call.args[0] && !index) ? 0 : -20;
  if (call.owner && item.owner === call.owner) rank += 20;
  for (const [i, arg] of call.args.entries()) {
    const param = parameters[i];
    if (!param) continue;
    if (literalMatches(arg, param)) rank += 3;
  }
  return { hint: describe(item, call, active), rank };
}

function describe(item: Declaration, call: Call, active: number) {
  const { parameters } = item;
  const command = call.command;
  return { prefix: item.name + (command ? ' ' : '('), parameters, active, documentation: item.documentation,
    suffix: (command ? '' : ')') + (item.suffix ? ' ' + item.suffix : ''), ...(command && { separator: ' ' as const }) };
}

export function callHelp({ files, position, mode }: SymbolRequest): Help | undefined {
  const file = files[0];
  if (!file || !withinBudget(files) || !fits(file.source) || !Number.isSafeInteger(position) ||
      position < 0 || position > file.source.length) return;
  const { language } = file;
  if (mode !== 'info' && mode !== 'signature') return;
  const info = mode === 'info' ? infoContext(file.source, position, language) : undefined;
  const call = mode === 'info' ? info : callContext(file.source, position, language);
  if (!call) return;
  const excluded = typePackages(language, files).excluded;
  type Candidate = Declaration & { index?: number };
  const items = new Map<string, Candidate>();
  let selected: Candidate | undefined;
  const insensitive = ['powershell', 'sql', 'php'].includes(language);
  for (const [index, entry] of files.entries()) {
    if (index && info && !info.callable && !selected) return;
    if (!fits(entry.source) || excluded.has(entry.name)) continue;
    const header = language === 'cpp' && entry.language === 'c' && /\.h$/i.test(entry.name);
    if (!header && entry.language !== language) continue;
    if (insensitive ? !entry.source.toLowerCase().includes(call.name.toLowerCase()) : !entry.source.includes(call.name)) continue;
    for (const item of declarations(entry, call)) {
      const here = index === 0 && item.start === call.start;
      if (here && !info) return;
      const candidate = { ...item, index };
      if (here) selected ??= candidate;
      const key = JSON.stringify([item.owner, item.name, item.parameters]);
      if (here || !items.has(key) || (!items.get(key)!.documentation && items.get(key) !== selected)) items.set(key, candidate);
    }
    if (items.size >= 64) break;
  }
  if (info && !info.callable && !selected) return;
  let options: Candidate[] = items.size ? [...items.values()] : builtins(language, call.name);
  const owner = selected?.owner ?? call.owner;
  if (owner && options.some(item => item.owner === owner)) options = options.filter(item => item.owner === owner);
  if (info) {
    if (selected) options.sort((a, b) => Number(b === selected) - Number(a === selected));
    return signatureList(options.map(item => ({
      ...describe(item, call, -1),
      ...(item.index !== undefined && { origin: { index: item.index, from: item.start } }),
    })));
  }
  const ranked = options.map(item => score(item, call)).sort((a, b) => b.rank - a.rank);
  return signatureList(ranked.map(row => row.hint));
}
