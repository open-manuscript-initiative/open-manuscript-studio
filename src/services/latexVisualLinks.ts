import type { VisualLink } from '../model/crossReferences';
import { crossReferenceSource, type CrossIndex } from '../model/latexCrossReferences';
import { escapeLatexText } from './latexEscaping';

// Visual editors expose plain cells and captions. Keep their semantic slots
// separate. Never interpret a TeX-looking string typed in a plain text field.
export function visualWriter(entries: VisualLink[] | undefined, block: string, links: CrossIndex, original = false) {
  const fields = new Map<string, VisualLink[]>();
  let valid = !entries || (Array.isArray(entries) && entries.length <= 2000);
  if (entries && valid) {
    for (const entry of entries) {
      if (typeof entry?.field !== 'string') { valid = false; break; }
      const field = fields.get(entry.field) ?? [];
      field.push(entry);
      fields.set(entry.field, field);
    }
  }
  function write(value: string, field: string) {
    const fallback = () => { valid = false; return escapeLatexText(value); };
    const slots = fields.get(field);
    if (!slots) return escapeLatexText(value);
    fields.delete(field);
    let at = 0, out = '';
    for (const { from, text, attrs } of slots) {
      if (!Number.isSafeInteger(from) || from < 0 || !text || typeof text !== 'string' || !attrs) return fallback();
      let start = from;
      if (from < at || !value.startsWith(text, from)) {
        start = value.indexOf(text, at);
        if (start < 0 || value.indexOf(text, start + text.length) >= 0) return fallback();
      }
      const command = crossReferenceSource(attrs, block, links, original);
      if (!command) return fallback();
      out += escapeLatexText(value.slice(at, start)) + command;
      at = start + text.length;
    }
    return out + escapeLatexText(value.slice(at));
  }
  return { write, complete: () => valid && !fields.size };
}
