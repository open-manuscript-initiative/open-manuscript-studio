import { validRename } from '../../../scripts/code-tools/project-lsp/rename.mjs';
import { grammars } from './checks/outline';
import type { ProjectFile } from './checks/project';
import type { LocalOutcome } from './runtime/localRun';

export const memberLanguages = ['javascript', 'typescript', 'python', 'lua'] as const;
type MemberLanguage = (typeof memberLanguages)[number];

// Use the same target for the UI preview and the isolated guest. Keywords
// such as "const" are not expressions, even though they look like identifiers.
export function memberTarget({ source, language }: ProjectFile, position: number) {
  if (
    !Number.isInteger(position) ||
    position < 0 ||
    position > source.length ||
    !memberLanguages.some(id => id === language)
  )
    return;
  const word = /[\p{ID_Continue}$]/u;
  let from = position,
    to = position;
  while (from && word.test(source[from - 1]!)) {
    from--;
    if (to - from > 96) return;
  }
  while (to < source.length && word.test(source[to]!)) {
    to++;
    if (to - from > 96) return;
  }
  const name = source.slice(from, to);
  if (!/^[A-Za-z_][A-Za-z_0-9]{0,95}$/.test(name) || source[from - 1] === '.') return;
  if (language === 'lua') return validRename(language, name) ? name : undefined;
  if (language !== 'javascript' && language !== 'typescript' && language !== 'python') return;
  const token = grammars[language].parse(name).resolveInner(0, 1);
  return token.name === 'VariableName' && token.to === name.length ? name : undefined;
}

// Append a fixed probe only to a disposable guest entry. Accept one identifier,
// never an arbitrary expression or a path. No host eval or property getter calls.
export function memberProbe(entry: ProjectFile, position: number) {
  const { source, language } = entry;
  const name = memberTarget(entry, position);
  if (!name) throw Error('Select a module-level name');
  const marker = 'OMI_API_' + crypto.randomUUID().replaceAll('-', '');
  const code =
    language === 'python'
      ? [
          'def __omi_inspect_api(obj):',
          '    for k,v in vars(obj).items():',
          '        if isinstance(k,str) and k.isidentifier() and not k.startswith("__"):',
          '            print("' + marker + '", k, type(v).__name__, sep=":")',
          '    print("' + marker + ':end")',
          '__omi_inspect_api(' + name + ')',
        ]
      : language === 'lua'
        ? [
            'do',
            '  for k,v in next,' + name + ' do',
            '    if type(k)=="string" and string.match(k,"^[%a_][%w_]*$") then print("' +
              marker +
              ':"..k..":"..type(v)) end',
            '  end',
            '  print("' + marker + ':end")',
            'end',
          ]
        : [
            ';((obj) => {',
            ' const report = (target,prefix) => {',
            '   for (const [k,d] of Object.entries(Object.getOwnPropertyDescriptors(target))) {',
            '     if (/^[A-Za-z_$][A-Za-z_0-9$]*$/.test(k) && !(prefix && k==="constructor") && !(typeof target==="function" && ["prototype","name","length","caller","arguments"].includes(k)))',
            '       console.log("' + marker + ':"+prefix+k+":"+("value" in d ? typeof d.value : "accessor"));',
            '   }',
            ' };',
            ' report(obj,"");',
            ' if (typeof obj==="function" && obj.prototype) report(obj.prototype,"prototype.");',
            ' console.log("' + marker + ':end");',
            '})(' + name + ');',
          ];
  return { name, marker, language: language as MemberLanguage, source: source + '\n' + code.join('\n') + '\n' };
}

// Printed output is untrusted, even on a successful run. Only accept this
// run's bounded name/type pairs. Never persist stdout, exceptions or values.
export function observedMembers(probe: ReturnType<typeof memberProbe>, outcome: LocalOutcome) {
  if (outcome.status !== 'done') throw Error('API probe failed');
  const prefix = probe.marker + ':';
  const lines = outcome.output.split(/\r?\n/).filter(line => line.startsWith(prefix));
  if (lines.pop() !== prefix + 'end' || lines.length > 256) throw Error('Incomplete API sample');
  return lines
    .map(line => {
      const value = line.slice(prefix.length);
      if (
        !/^(?:prototype\.)?[\p{ID_Start}_$][\p{ID_Continue}$]{0,95}:[\p{ID_Start}_][\p{ID_Continue}]{0,95}$/u.test(
          value
        )
      )
        throw Error('Invalid API sample');
      return probe.name + '.' + value;
    })
    .sort();
}
