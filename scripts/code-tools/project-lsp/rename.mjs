// Shared by the guest and the editor. Neither side applies server-provided
// text. The only possible change is the exact name entered in the preview.
const suffixes = {
  c: ['c', 'h'], cpp: ['cpp', 'cxx', 'cc', 'c', 'hpp', 'h'], rust: ['rs'], go: ['go'], shell: ['sh', 'bash'],
  java: ['java'], csharp: ['cs'], php: ['php'], ruby: ['rb'], julia: ['jl'], r: ['r'], lua: ['lua'],
  sql: ['sql'], powershell: ['ps1', 'psm1'],
};
export const renameLanguages = Object.keys(suffixes);
const names = {
  shell: /^[A-Za-z_][A-Za-z0-9_]*$/,
  powershell: /^\$?[\p{ID_Start}_][\p{ID_Continue}_]*(?:-[\p{ID_Continue}_]+)*$/u,
  php: /^\$?[\p{ID_Start}_][\p{ID_Continue}_]*$/u,
  r: /^(?:\.(?![0-9])|\p{ID_Start})[\p{ID_Continue}.]*$/u,
  ruby: /^@?[\p{ID_Start}_]\p{ID_Continue}*[?!]?$/u,
  julia: /^[\p{ID_Start}_]\p{ID_Continue}*!?$/u,
};
const normal = /^[\p{ID_Start}_]\p{ID_Continue}*$/u;
const reserved = {
  shell: 'if then else elif fi case esac do done for in function select time until while coproc',
  sql: 'select from join as table create update delete alter insert drop into where group having order by set with null primary key index distinct values union on limit offset and or not case when then else end',
  powershell: 'function filter class if else elseif while do switch break return continue for foreach in try catch finally throw trap param begin process end exit',
  lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
  julia: 'baremodule begin break catch const continue do else elseif end export false finally for function global if import let local macro module quote return struct true try using while',
  ruby: 'alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield',
  r: 'if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA',
  php: 'class function namespace use const static public private protected if else for foreach as while do return break continue new echo throw try catch match enum yield abstract interface trait',
  rust: 'as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn',
  go: 'break default func interface select case defer go map struct chan else goto package switch const fallthrough if range type continue for import return var',
};
const key = (language, name) => (language === 'powershell' || language === 'sql' ||
  (language === 'php' && !name.startsWith('$'))) ? name.toLowerCase() : name;

export function validRename(language, name) {
  return renameLanguages.includes(language) && typeof name === 'string' && name.length <= 128 &&
    (names[language] ?? normal).test(name) && !reserved[language]?.split(' ').includes(key(language, name));
}

export function checkedRename(language, files, position, next, ranges) {
  if (!validRename(language, next) || !Array.isArray(ranges) || !ranges.length || ranges.length > 128 ||
      !Number.isSafeInteger(position)) return;
  const pattern = names[language] ?? normal;
  const boundary = language === 'r' ? /[\p{ID_Continue}.]/u : language === 'powershell' ? /[\p{ID_Continue}$-]/u :
    language === 'php' ? /[\p{ID_Continue}$]/u : /[\p{ID_Continue}]/u;
  const relevant = i => !i || suffixes[language].includes(files[i].name.split('.').pop().toLowerCase());
  let old, cursor = false;
  const edits = [];
  for (const range of ranges) {
    if (!range) return;
    const { index, from, to } = range;
    if (![index, from, to].every(Number.isSafeInteger) || !files[index] || !relevant(index) ||
        from < 0 || from >= to || to - from > 128) return;
    const { source, name } = files[index];
    if (/(?:^|\/)(?:vendor|node_modules)\//i.test(name) || to > source.length ||
        boundary.test(source.charAt(from - 1)) || boundary.test(source.charAt(to))) return;
    const word = source.slice(from, to);
    if (!pattern.test(word) || word.match(/^[$@]/)?.[0] !== next.match(/^[$@]/)?.[0]) return;
    old ??= key(language, word);
    if (key(language, word) !== old || key(language, next) === old) return;
    if (index === 0 && from <= position && position <= to) cursor = true;
    edits.push({ index, from, to, after: next });
  }
  if (!cursor) return;
  // Conservative capture guard, including existing unresolved uses. Recheck
  // the binding on a second snapshot in the guest before offering any edit.
  const escaped = next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const insensitive = ['powershell', 'sql'].includes(language) || (language === 'php' && !next.startsWith('$'));
  const collision = new RegExp('(?<!' + boundary.source + ')' + escaped + '(?!' + boundary.source + ')', insensitive ? 'iu' : 'u');
  if (files.some((file, i) => relevant(i) && collision.test(file.source))) return;
  edits.sort((a, b) => a.index - b.index || a.from - b.from);
  for (let i = 1; i < edits.length; ++i) {
    if (edits[i].index === edits[i - 1].index && edits[i].from < edits[i - 1].to) return;
  }
  return edits;
}
