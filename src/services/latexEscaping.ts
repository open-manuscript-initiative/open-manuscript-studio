export const latexStrikeSupport = String.raw`\IfFileExists{ulem.sty}{\usepackage[normalem]{ulem}}{}
\providecommand{\sout}[1]{\leavevmode\begingroup\setbox0=\hbox{#1}\rlap{\raisebox{.5ex}{\rule{\wd0}{.4pt}}}\box0\endgroup}`;

export const latexTextCommands = new Map([['bold', 'textbf'], ['italic', 'textit'], ['omiUnderline', 'underline'], ['underline', 'underline'], ['code', 'texttt'],
  ['omiSuperscript', 'textsuperscript'], ['omiSubscript', 'textsubscript'], ['omiSmallCaps', 'textsc'], ['strike', 'sout']]);

const LATEX_TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '#': '\\#',
  '$': '\\$',
  '%': '\\%',
  '&': '\\&',
  '_': '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

const LATEX_URL_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '%5C',
  '{': '%7B',
  '}': '%7D',
  '%': '\\%',
  '#': '\\#',
};

/**
 * Escape plain text for a LaTeX document in one pass. Generated escape
 * sequences are never fed back through another replacement step.
 */
export function escapeLatexText(value: string): string {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? '';
    if (character === '\r') {
      if (value[index + 1] === '\n') index += 1;
      result += '\\\\ ';
      continue;
    }
    if (character === '\n') {
      result += '\\\\ ';
      continue;
    }
    result += LATEX_TEXT_ESCAPES[character] ?? character;
  }
  return result;
}

/** Escape a URL used inside hyperref's braced URL argument. */
export function escapeLatexUrl(value: string): string {
  let result = '';
  for (const character of value) {
    result += LATEX_URL_ESCAPES[character] ?? character;
  }
  return result;
}

// Generated articles have no bibliography processor. Show literal keys
// instead of question marks while preserving the original citation commands
// in the document body. Never inject this shim into a user's source project.
export const latexCitationPreview = String.raw`\AtBeginDocument{%
  \RenewDocumentCommand{\cite}{o o m}{%
    [\IfValueT{#2}{#1\space}\texttt{\detokenize{#3}}\IfValueTF{#2}{, #2}{\IfValueT{#1}{, #1}}]}%
  \let\citep\cite \let\citet\cite \let\parencite\cite \let\textcite\cite \let\autocite\cite
}`;
