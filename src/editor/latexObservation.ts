import { group, scanLatex } from './latexMacros';
import type { LatexFile } from './latexFiles';
import { escapeLatexText } from '../services/latexEscaping';

export type LatexSite = { name: string; from: number; call: string };
export type Measured = LatexSite & { value: string };
const allowed = /^[\p{L}@]{1,80}$/u;
const forbidden = /^(?:begin|end|def|gdef|edef|xdef|let|include|input|includegraphics|write|typeout|if.*|else|fi|directlua|csname|endcsname|usepackage|documentclass|catcode|newcommand|renewcommand|newenvironment)$/;

export function suggestedMacros(files: LatexFile[]) {
  const names = new Set<string>();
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
      if (/\\(?:if|the|arabic|roman|Roman|alph|Alph|value|number|csname|numexpr)/.test(def.macro.body)) names.add(def.name);
    }
    for (const match of masked.matchAll(/\\(?:[ex]def\s*\\([a-zA-Z@]+)|(the[a-zA-Z@]+|arabic|roman|Roman|alph|Alph|today)\b)/g)) {
      names.add(match[1] ?? match[2]!);
      if (names.size >= 32) break;
    }
  }
  return [...names].filter(n => allowed.test(n) && !forbidden.test(n)).slice(0, 32);
}

// Instrument only selected, top-level calls in a temporary copy. Skip
// comments, verbatim, declarations, grouped arguments and control flow.
export function latexSites(files: LatexFile[], names: string[]) {
  if (!names.length || names.length > 32 || names.some(n => !allowed.test(n) || forbidden.test(n))) throw Error('macro names');
  const sites: LatexSite[] = [];
  for (const file of files) {
    if (!/\.(?:tex|ltx)$/i.test(file.name)) continue;
    const { masked, definitions, opaque, from, to } = scanLatex(file.source);
    const tokens = /\\([\p{L}@]+|.)|[{}]/gu;
    tokens.lastIndex = from;
    let token, depth = 0, def = 0;
    while ((token = tokens.exec(masked)) && token.index < to) {
      while (definitions[def] && definitions[def]!.to <= token.index) def++;
      const skip = opaque.get(token.index) ?? (definitions[def]?.from === token.index ? definitions[def]?.to : undefined);
      if (skip !== undefined) { tokens.lastIndex = skip; continue; }
      if (token[0] === '{') depth++;
      if (token[0] === '}') depth = Math.max(0, depth - 1);
      if (depth || !token[1] || !names.includes(token[1])) continue;
      const prefix = masked.slice(Math.max(from, token.index - 100), token.index);
      if (/\\(?:[egx]?def|let|newif|newcommand|renewcommand|providecommand|ifx|noexpand|expandafter|the|meaning|string)\s*$/.test(prefix)) continue;
      let end = tokens.lastIndex;
      try {
        for (let i = 0; i < 9 && (masked[end] === '{' || masked[end] === '['); i++) {
          end = group(masked, end, masked[end]!).to;
        }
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

export function instrumentLatex(files: LatexFile[], sites: LatexSite[], nonce: string) {
  if (!/^[a-f0-9]{32}$/.test(nonce) || !sites.length || sites.length > 64) throw Error('sites');
  return files.map(({ name, source }) => {
    const pieces: string[] = [];
    let last = 0;
    sites.forEach((site, i) => {
      if (site.name !== name) return;
      if (site.from < last || !source.startsWith(site.call, site.from)) throw Error('changed');
      pieces.push(source.slice(last, site.from), '\\typeout{OMI' + nonce + '-' + i + '[' + site.call + ']OMI}');
      last = site.from;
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

export function measuredText(raw: string, origin: { name: string; from: number; to: number }, observations: Measured[]) {
  let pos = 0;
  const parts: string[] = [];
  for (const sample of observations) {
    if (sample.name !== origin.name || sample.from < origin.from || sample.from >= origin.to) continue;
    const index = sample.from - origin.from;
    if (pos > index || !raw.startsWith(sample.call, index)) throw Error('stale observation');
    parts.push(raw.slice(pos, index), escapeLatexText(sample.value));
    pos = index + sample.call.length;
  }
  return parts.length ? parts.join('') + raw.slice(pos) : undefined;
}
