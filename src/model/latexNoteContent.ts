import { renderLatexMath } from './equationRendering';

// Keep external citation keys separate from Studio record IDs. A key need
// not exist in this manuscript's bibliography. Never invent a CSL target.
export const latexCitation = 'omiLatexCitation';
export const displayMath = 'omiNoteDisplayMath';
export const inlineMath = 'omiInlineMath';

// Only simple, literal pre/postnotes. In particular no expansion, nested
// delimiters, comments or active characters in options or citation keys.
export function readLatexCitation(source: string, from = 0) {
  const pattern = /\\(cite|citep|citet|textcite|parencite|autocite)[ \t]*(?:\[([^[\]{}%$#&_^~\\\r\n\0]{0,256})\][ \t]*)?(?:\[([^[\]{}%$#&_^~\\\r\n\0]{0,256})\][ \t]*)?\{([A-Za-z0-9._:/+,\- \t]{1,2048})\}/y;
  pattern.lastIndex = from;
  const match = pattern.exec(source);
  if (!match) return;
  const keys = match[4]!.split(',').map(key => key.trim());
  if (keys.length > 64 || keys.some(key => !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$/.test(key))) return;
  const prefix = match[3] === undefined ? '' : match[2];
  const suffix = match[3] ?? match[2];
  const label = '[' + (prefix ? prefix + ' ' : '') + keys.join(', ') + (suffix ? ', ' + suffix : '') + ']';
  return { text: match[0], to: pattern.lastIndex, label, command: match[1]!, keys, prefix, suffix };
}

export function citationLabel(value: string) {
  const parsed = readLatexCitation(value);
  return parsed?.to === value.length ? parsed.label : undefined;
}

// The same checks apply to imported math and to untrusted bodyContent at
// export. KaTeX owns rendering, but TeX delimiters and comments must not
// escape the note or introduce a second command in the generated file.
export function noteMath(source: string, display: boolean) {
  if (/[\0\r\n%$]|\\[()[\]]|\\(?:def|gdef|let|newcommand|renewcommand|providecommand|verb|begin|end)\b|\^\^/.test(source)) return;
  const result = renderLatexMath(source);
  if (!result.error) return display ? result.mathml : result.mathml.replace('display="block"', 'display="inline"');
}
