import { type EditorState, TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';

export const languages = {
  text: ['txt'], python: ['py', 'pyw'], r: ['r'], julia: ['jl'], javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'], jsx: ['jsx'], tsx: ['tsx'], php: ['php'], html: ['html', 'htm'],
  css: ['css'], xml: ['xml', 'jats', 'tei', 'xsl', 'xsd', 'svg'], json: ['json'], yaml: ['yaml', 'yml'],
  markdown: ['md', 'markdown'], latex: ['tex', 'sty', 'cls'], sql: ['sql'], shell: ['sh', 'bash'],
  powershell: ['ps1'], c: ['c', 'h'], cpp: ['cpp', 'cc', 'hpp'], csharp: ['cs'], java: ['java'],
  rust: ['rs'], go: ['go'], ruby: ['rb'], lua: ['lua'],
} as const;
export type CodeLanguage = keyof typeof languages;
export const codeLanguages = Object.keys(languages) as CodeLanguage[];
export const codeLimit = 2 * 1024 * 1024;

export function languageForFile(name: string): CodeLanguage {
  const extension = name.split('.').pop()?.toLowerCase();
  return codeLanguages.find(language => languages[language].some(value => value === extension)) ?? 'text';
}

export function codeFileName(name: string, language: CodeLanguage) {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '') || 'source';
  return base.includes('.') && !base.endsWith('.') ? base : base + '.' + languages[language][0];
}

export function readCodeFile(bytes: ArrayBuffer) {
  if (bytes.byteLength > codeLimit) throw new Error('size');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (text.includes('\0')) throw new Error('binary');
  return {
    text: text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'),
    bom: text.startsWith('\uFEFF'),
    eol: text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n',
  };
}

export function codeAtSelection(state: EditorState) {
  const { $from, $to } = state.selection;
  return $from.sameParent($to) && $from.parent.type.name === 'codeBlock' ? $from.parent : null;
}

// A literal, non-executable listing preserves columns and indentation in the
// existing OMI model. Replace characters that cannot be represented in XML.
function manuscriptOutput(value: string) {
  return value.replace(/\r\n?/g, '\n').replace(/[^\t\n\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '\uFFFD');
}

export type CodeInsertion =
  | { kind: 'source'; text: string; language: CodeLanguage }
  | { kind: 'output'; output: string }
  | { kind: 'both'; text: string; language: CodeLanguage; output: string };

// A single transaction keeps the manuscript's native undo and collaboration owners.
// Never interpret source as HTML, and never replace a selection containing notes or citations.
export function codeTransaction(state: EditorState, insertion: CodeInsertion) {
  const { $from, $to } = state.selection;
  const type = state.schema.nodes.codeBlock;
  if (!type || !$from.depth || !$to.depth) return null;
  const output = insertion.kind === 'source' ? '' : manuscriptOutput(insertion.output);
  if (insertion.kind !== 'source' && !output.trim()) return null;
  const text = insertion.kind === 'output' ? output : insertion.text;
  if (!text.length || text.includes('\0')) return null;
  const previous = insertion.kind === 'output' ? null : codeAtSelection(state);
  const language = insertion.kind === 'output' || (previous?.attrs.language === 'output' && insertion.language === 'text')
    ? 'output' : insertion.language;
  const empty = $from.depth === 1 && $from.sameParent($to) && $from.parent.type.name === 'paragraph' && !$from.parent.content.size;
  const attrs = previous || empty ? $from.parent.attrs : {};
  const code = type.createChecked({ ...attrs, language }, state.schema.text(text));
  const tr = closeHistory(state.tr);
  if (previous || empty) {
    tr.replaceWith($from.before(), $from.after(), code);
  } else {
    // A block belongs after the current structural unit, never inside a heading or list.
    tr.insert($to.after(1), code);
  }
  if (!tr.docChanged) return null;
  const start = previous || empty ? $from.before() : $to.after(1);
  let cursor = start + 1 + text.length;
  if (insertion.kind === 'both') {
    // Let the structure normalizer assign a fresh block ID to the result.
    const after = tr.doc.resolve(cursor).after(1);
    tr.insert(after, type.createChecked({ language: 'output' }, state.schema.text(output)));
    cursor = after + 1 + output.length;
  }
  tr.setSelection(TextSelection.create(tr.doc, cursor));
  return tr.scrollIntoView();
}
