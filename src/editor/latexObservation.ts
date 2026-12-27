import { group, scanLatex } from './latexMacros';
import type { LatexFile } from './latexFiles';
import { escapeLatexText } from '../services/latexEscaping';

export type LatexSite = { name: string; from: number; call: string };
export type Measured = LatexSite & { value: string };
const allowed = /^[\p{L}@]{1,80}$/u;
const forbidden = /^(?:begin|end|def|gdef|edef|xdef|let|include|input|includegraphics|write|typeout|if.*|else|fi|directlua|csname|endcsname|usepackage|documentclass|catcode|newcommand|renewcommand|newenvironment)$/;

export function suggestedMacros(files: LatexFile[]) {
  const names = new Set<string>();
  const callers = new Map<string, Set<string>>();
  for (const { source } of files) {
    if (names.size >= 32) break;
    const { definitions, masked, opaque } = scanLatex(source);
    for (const [from, to] of opaque) {
      for (const definition of masked.slice(from, to).matchAll(/\\(?:g?def|(?:re)?newcommand)\s*\{?\\([a-zA-Z@]+)/g)) {
        names.add(definition[1]!);
        if (names.size >= 32) break;
      }
    }
    for (const def of definitions) {
      const body = def.kind === 'let' ? '\\' + def.macro.body : def.macro.body;
      if (/\\(?:if|the|arabic|roman|Roman|alph|Alph|value|number|csname|numexpr|(?:ref)?stepcounter|(?:set|addto)counter|global|advance|multiply|divide|[egx]def|immediate|write|label|ref\b|pageref|protected@edef|random)/.test(body)) names.add(def.name);
      for (const use of body.matchAll(/\\([a-zA-Z@]+)/g)) {
        const parents = callers.get(use[1]!) ?? new Set<string>();
        parents.add(def.name);
        callers.set(use[1]!, parents);
      }
    }
    for (const match of masked.matchAll(/\\(?:[ex]def\s*\\([a-zA-Z@]+)|(the[a-zA-Z@]+|arabic|roman|Roman|alph|Alph|today)\b)/g)) {
      names.add(match[1] ?? match[2]!);
      if (names.size >= 32) break;
    }
  }
  // Set iteration visits newly added parents, including wrappers in other files.
  for (const name of names) {
    for (const parent of callers.get(name) ?? []) names.add(parent);
  }
  return [...names].filter(n => allowed.test(n) && !forbidden.test(n)).slice(0, 32);
}

// Only transparent text formatting may surround a measured call. Moving
// arguments (headings/captions), definitions and arbitrary groups remain opaque.
const inlineText = /^(?:textbf|textit|emph|texttt|underline|textsc|textsuperscript|textsubscript|sout)$/;
export function latexSites(files: LatexFile[], names: string[]) {
  if (!names.length || names.length > 32 || names.some(n => !allowed.test(n) || forbidden.test(n))) throw Error('macro names');
  const sites: LatexSite[] = [];
  const scans = files.filter(f => /\.(?:tex|ltx|cls|sty|def)$/i.test(f.name)).map(file => ({ file, ...scanLatex(file.source) }));
  // A marker between a command and a required argument would itself be
  // consumed as the argument. Use declared signatures, even across files.
  const signatures = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const { definitions } of scans) {
    for (const { name, macro, kind } of definitions) {
      if (kind === 'let') {
        if (aliases.has(name) && aliases.get(name) !== macro.body) signatures.set(name, '?');
        aliases.set(name, macro.body);
        continue;
      }
      const signature = macro.args.map(a => a.test === 'star' ? '*' : a.test || a.optional !== undefined ? '[' : '{').join('');
      signatures.set(name, signatures.has(name) && signatures.get(name) !== signature ? '?' : signature);
    }
  }
  for (const [name, target] of aliases) {
    // An unresolved or conflicting alias cannot safely be instrumented.
    const signature = aliases.has(target) ? '?' : signatures.get(target) ?? '?';
    signatures.set(name, signatures.has(name) && signatures.get(name) !== signature ? '?' : signature);
  }
  for (const { file, masked, definitions, opaque, from, to } of scans) {
    if (!/\.(?:tex|ltx)$/i.test(file.name)) continue;
    const tokens = /\\([\p{L}@]+|.)|[{}]/gu;
    tokens.lastIndex = from;
    let token, depth = 0, def = 0, styled = 0;
    while ((token = tokens.exec(masked)) && token.index < to) {
      while (definitions[def] && definitions[def]!.to <= token.index) def++;
      const skip = opaque.get(token.index) ?? (definitions[def]?.from === token.index ? definitions[def]?.to : undefined);
      if (skip !== undefined) { tokens.lastIndex = skip; continue; }
      if (token[0] === '{') depth++;
      if (token[0] === '}') {
        if (depth) depth--;
        else if (styled) styled--;
      }
      if (depth || !token[1]) continue;
      if (/^(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|captionof|title|author|footnote|includegraphics)$/.test(token[1])) {
        // Also skip short titles and optional captions written to auxiliary files.
        let start = tokens.lastIndex;
        if (masked[start] === '*') start++;
        while (/\s/.test(masked[start] ?? '')) start++;
        if (masked[start] === '[') {
          try { tokens.lastIndex = group(masked, start, '[').to; }
          catch { break; }
        }
        continue;
      }
      if (inlineText.test(token[1]) && !signatures.has(token[1])) {
        let start = tokens.lastIndex;
        while (masked[start] === ' ' || masked[start] === '\t') start++;
        if (masked[start] === '{') {
          styled++;
          tokens.lastIndex = start + 1;
        }
        continue;
      }
      if (!names.includes(token[1])) continue;
      const prefix = masked.slice(Math.max(from, token.index - 100), token.index);
      if (/\\(?:[egx]?def|let|newif|newcommand|renewcommand|providecommand|ifx|noexpand|expandafter|the|meaning|string)\s*$/.test(prefix)) continue;
      let end = tokens.lastIndex;
      try {
        const signature = signatures.get(token[1]);
        if (signature === '?') continue;
        if (signature === undefined && masked[end] === '*') end++;
        for (let i = 0; i < (signature?.length ?? 9); i++) {
          const kind = signature?.[i];
          let next = end;
          while (masked[next] === ' ' || masked[next] === '\t') next++;
          if (kind === '*') {
            if (masked[next] === '*') end = next + 1;
          } else if (kind === '{') end = group(masked, next).to;
          else if (masked[next] === '[') end = group(masked, next, '[').to;
          else if (kind === undefined) {
            if (masked[next] !== '{') break;
            end = group(masked, next).to;
          }
        }
        if (signature === '' && masked.startsWith('{}', end)) end += 2;
      } catch { continue; }
      const call = file.source.slice(token.index, end);
      if (call.length > 256 || /[\r\n%#]/.test(call) || masked.slice(token.index, end) !== call) continue;
      sites.push({ name: file.name, from: token.index, call });
      if (sites.length >= 64) return sites;
      tokens.lastIndex = end;
    }
  }
  return sites;
}

export function instrumentLatex(files: LatexFile[], sites: LatexSite[], nonce: string, engine = 'pdflatex') {
  // Two independent zero-length marked spans stay balanced even on a page
  // break. Never copy a call into a write, box, edef or extra TeX group.
  const literal = engine === 'xelatex' ? '\\special{pdf:code ' :
    engine === 'lualatex' ? '\\pdfextension literal direct {' : '\\pdfliteral direct {';
  const mark = (side: string, i: number) => literal + '/OMI' + nonce + side + i + ' BMC EMC}';
  if (!/^[a-f0-9]{32}$/.test(nonce) || !sites.length || sites.length > 64) throw Error('sites');
  return files.map(({ name, source }) => {
    const pieces: string[] = [];
    let last = 0;
    sites.forEach((site, i) => {
      if (site.name !== name) return;
      if (site.from < last || !source.startsWith(site.call, site.from)) throw Error('changed');
      pieces.push(source.slice(last, site.from), mark('S', i), site.call, mark('E', i));
      last = site.from + site.call.length;
      // Preserve TeX's swallowing of spaces after a bare control word.
      if (/^\\[\p{L}@]+$/u.test(site.call) && /\s/.test(source[last] ?? '')) pieces.push('\\relax');
    });
    return { name, source: pieces.join('') + source.slice(last) };
  });
}

// Treat the guest's output as plain, untrusted text. A call executed with
// multiple different values cannot be represented by one snapshot.
export function readMeasurements(sites: LatexSite[], samples: unknown): Measured[] {
  if (!Array.isArray(samples) || samples.length > 256) throw Error('samples');
  const values = new Map<number, Set<string>>();
  for (const item of samples) {
    if (!Array.isArray(item) || item.length !== 2 || !Number.isInteger(item[0]) || !sites[item[0]] ||
        typeof item[1] !== 'string' || item[1].length > 512 || /[\\{}\p{Cc}\p{Cf}]/u.test(item[1])) throw Error('observation');
    const seen = values.get(item[0]) ?? new Set<string>();
    seen.add(item[1]);
    values.set(item[0], seen);
  }
  return sites.flatMap((site, i) => {
    const seen = values.get(i);
    return seen?.size === 1 ? [{ ...site, value: [...seen][0]! }] : [];
  });
}

export function measuredText(raw: string, origin: { name: string; from: number; to: number }, observations: Measured[],
  samples?: Map<number, { call: string; escaped: string }>) {
  let pos = 0;
  const parts: string[] = [];
  for (const sample of observations) {
    if (sample.name !== origin.name || sample.from < origin.from || sample.from >= origin.to) continue;
    const index = sample.from - origin.from;
    if (pos > index || !raw.startsWith(sample.call, index)) throw Error('stale observation');
    const escaped = escapeLatexText(sample.value);
    samples?.set(index, { call: sample.call, escaped });
    parts.push(raw.slice(pos, index), escaped);
    pos = index + sample.call.length;
  }
  return parts.length ? parts.join('') + raw.slice(pos) : undefined;
}
