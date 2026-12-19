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

// A single transaction keeps the manuscript's native undo and collaboration owners.
// Never interpret source as HTML, and never replace a selection containing notes or citations.
export function codeTransaction(state: EditorState, text: string, language: CodeLanguage) {
  const { $from, $to } = state.selection;
  const type = state.schema.nodes.codeBlock;
  if (!type || !$from.depth || !$to.depth || !text.length || text.includes('\0')) return null;
  const previous = codeAtSelection(state);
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
  const end = previous || empty ? $from.before() : $to.after(1);
  tr.setSelection(TextSelection.create(tr.doc, end + 1 + text.length));
  return tr.scrollIntoView();
}
