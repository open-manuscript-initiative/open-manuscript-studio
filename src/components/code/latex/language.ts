import type { SymbolRequest, WebOptions } from '../checks/symbols';
import { fits, withinBudget } from '../checks/project';
import { hitLimit, type Location, type SearchReport } from '../../../model/projectSearch';
import { localPath, relativePath } from '../../../model/codeFiles';

const commands = `documentclass usepackage RequirePackage input include includeonly begin end title author date maketitle
tableofcontents part chapter section subsection subsubsection paragraph subparagraph appendix item emph textbf textit
texttt textsc underline footnote url href label ref eqref pageref autoref cref cite citep citet parencite textcite
bibliography bibliographystyle addbibresource printbibliography bibitem includegraphics caption centering hline multicolumn
newcommand renewcommand providecommand newenvironment renewenvironment def gdef DeclareMathOperator newtheorem
DeclareRobustCommand NewDocumentCommand RenewDocumentCommand ProvideDocumentCommand DeclareDocumentCommand
NewDocumentEnvironment RenewDocumentEnvironment ProvideDocumentEnvironment DeclareDocumentEnvironment IfBooleanTF IfValueTF IfNoValueTF
frac dfrac sqrt sum prod int lim left right mathbb mathcal mathbf mathrm text alpha beta gamma delta epsilon theta
lambda mu pi sigma phi omega cdot times leq geq infty partial nabla begin end newpage clearpage pagebreak vspace
hspace noindent smallskip medskip bigskip draw node path fill addplot tikzset`.split(/\s+/);
const environments = `document abstract itemize enumerate description quote quotation center flushleft flushright
figure table tabular tabularx longtable minipage verbatim equation equation* align align* aligned gather cases
matrix pmatrix bmatrix array theorem proof tikzpicture axis thebibliography`.split(/\s+/);
const packages = 'amsmath amssymb amsthm mathtools babel fontenc inputenc fontspec graphicx geometry hyperref xcolor microtype booktabs longtable tabularx cleveref biblatex natbib tikz pgfplots listings fancyhdr enumitem'.split(' ');
const groups: Record<string, string> = {
  ref: 'ref', eqref: 'ref', pageref: 'ref', cref: 'ref', autoref: 'ref',
  cite: 'cite', citep: 'cite', citet: 'cite', parencite: 'cite', textcite: 'cite',
  begin: 'env', end: 'env', input: 'tex', include: 'tex', usepackage: 'sty',
  documentclass: 'cls', bibliography: 'bib', addbibresource: 'bib',
};

export function maskTex(source: string) {
  // Retain offsets in UTF-16. A doubled slash is a command, so the next
  // percent still introduces a comment.
  return source.replace(/\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?(?:\\end\{\1\}|$)|\\verb\*?([^\sA-Za-z])[^\n]*?(?:\2|(?=\n|$))|\\[\\%{}]|%[^\n]*/g,
    text => text.replace(/[^\n]/g, ' '));
}

export function latexIssues(source: string) {
  const stack: { name: string; from: number }[] = [];
  const problems: number[] = [];
  for (const token of maskTex(source).matchAll(/\\(begin|end)\s*\{([^{}\n]+)\}|[{}]/g)) {
    if (token[1] === 'begin' || token[0] === '{') stack.push({ name: token[2] ?? '', from: token.index });
    else if (stack.pop()?.name !== (token[2] ?? '')) problems.push(token.index);
    if (problems.length > 50) break;
  }
  return problems.concat(stack.slice(0, 51).map(entry => entry.from));
}

type Site = Location & { kind: string; name: string; def: boolean };
const key = /^[\p{L}\p{M}\p{N}_:./*+@-]{1,200}$/u;
export function latexSymbols({ files, mode, position }: SymbolRequest): SearchReport | WebOptions | undefined {
  if (!withinBudget(files) || !fits(files[0]!.source) || position < 0 || position > files[0]!.source.length) return;
  const sites: Site[] = [];
  const main = files[0]!;
  const active = maskTex(main.source);
  const before = active.slice(Math.max(0, position - 512), position);
  const arg = /\\([A-Za-z]+)\*?(?:\[[^\]\n]*\]){0,2}\s*\{[^{}\n]*$/.exec(before);
  const group = arg && Object.hasOwn(groups, arg[1]!) ? groups[arg[1]!] : undefined;
  const command = /\\([\p{L}@]*)$/u.exec(before);
  const kind = command ? 'command' : group;
  if (mode === 'complete' && (!kind || active[position - 1] !== main.source[position - 1])) return;
  for (const [index, file] of files.entries()) {
    if (!fits(file.source)) continue;
    const add = (kind: string, name: string, from: number, def: boolean) => {
      if (key.test(name) && sites.length < 24000) sites.push({ index, kind, name, from, to: from + name.length, def });
    };
    if (/\.bib$/i.test(file.name)) {
      for (const m of file.source.matchAll(/^[ \t]*@[a-z]+\s*[{(]\s*([^\s,{}]+)/gim)) add('cite', m[1]!, m.index + m[0].length - m[1]!.length, true);
    } else if (file.language === 'latex') {
      const body = index ? maskTex(file.source) : active;
      for (const m of body.matchAll(/\\([A-Za-z@]+)\*?(?:\[[^\]\n]*\]){0,2}\s*\{([^{}\n]*)\}/g)) {
        const name = m[1]!;
        const type = name === 'label' ? 'ref' : name === 'bibitem' ? 'cite' :
          /^(?:(?:new|renew)environment|(?:New|Renew|Provide|Declare)DocumentEnvironment|newtheorem)$/.test(name) ? 'env' : Object.hasOwn(groups, name) ? groups[name] : undefined;
        if (!type) continue;
        for (const token of m[2]!.matchAll(/[^\s,]+/g)) {
          add(type, token[0], m.index + m[0].length - 1 - m[2]!.length + token.index,
            name === 'label' || name === 'bibitem' || name.endsWith('environment') || name.endsWith('Environment') || name === 'newtheorem');
        }
      }
      for (const m of body.matchAll(/\\([\p{L}@]+)/gu)) {
        const prefix = body.slice(Math.max(0, m.index - 48), m.index);
        add('command', m[1]!, m.index + 1, /\\(?:(?:new|renew|provide)command|g?def|DeclareMathOperator|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)\*?\s*\{?\s*$/.test(prefix));
      }
    }
    if (sites.length >= 24000) return;
  }
  if (mode === 'complete' && kind) {
    const prefix = command?.[1] ?? /[^\s{},]*$/.exec(before)![0];
    const from = position - prefix.length;
    const suffix = command ? /^[\p{L}@]*/u : /^[\p{L}\p{M}\p{N}_:./*+@-]*/u;
    const to = position + suffix.exec(active.slice(position, position + 256))![0].length;
    const options = new Map<string, number>();
    function offer(label: string, index: number) {
      if (options.size < hitLimit && key.test(label) && label.startsWith(prefix) && !options.has(label)) options.set(label, index);
    }
    for (const site of sites) if (site.def && site.kind === kind) offer(site.name, site.index);
    if (['tex', 'bib', 'sty', 'cls'].includes(kind)) {
      files.forEach((f, index) => {
        if (!index || !f.name.endsWith('.' + kind)) return;
        const path = localPath(main.name, f.name);
        if (path) offer(kind === 'tex' && arg?.[1] === 'input' || arg?.[1] === 'addbibresource' ? path : path.slice(0, -4), index);
      });
    }
    const catalogue = kind === 'command' ? commands : kind === 'env' ? environments : kind === 'sty' ? packages :
      kind === 'cls' ? ['article', 'book', 'report', 'letter', 'beamer'] : [];
    for (const name of catalogue) offer(name, 0);
    return { from, to, options: [...options].map(([label, index]) => ({ label, index })) };
  }
  const current = sites.find(site => !site.index && site.from <= position && position <= site.to);
  if (!current) return { hits: [], truncated: false };
  const path = (s: Site) => relativePath(files[s.index]!.name, s.name.endsWith('.' + s.kind) ? s.name : s.name + '.' + s.kind);
  const file = ['tex', 'bib', 'sty', 'cls'].includes(current.kind);
  const hits: Location[] = [];
  if (file && mode === 'definition') {
    files.forEach((f, index) => { if (f.name === path(current)) hits.push({ index, from: 0, to: 0 }); });
  } else {
    for (const s of sites) {
      if (s.kind !== current.kind || s.def !== (mode === 'definition') ||
          (file ? !path(current) || path(s) !== path(current) : s.name !== current.name)) continue;
      if (hits.length >= hitLimit) return { hits, truncated: true };
      hits.push({ index: s.index, from: s.from, to: s.to });
    }
  }
  return { hits, truncated: false };
}
