import type { OmiAnnotation, OmiBibliographicRecord, OmiCitation, OmiCitationStyleId } from '../types/omi';
import { createNoteCitation, type OmiNoteCitation } from './noteCitations';
import { noteBodyPlainText, noteCitationNode, parseNoteBodyContent, type NoteJsonNode } from './noteRichText';
import { citationLabel, latexCitation } from './latexNoteContent';

// Only use the original BibTeX identifier stored by referenceInterchange.
// In particular an internal OMI ID is never a substitute for a missing key.
export function noteBibliography(records: readonly OmiBibliographicRecord[] = [], style: OmiCitationStyleId = 'apa-7', locale = 'en',
  occurrences: readonly OmiCitation[] = [], bodyStyle: OmiCitationStyleId = style) {
  const keys = new Map<string, string>();
  const targets = new Map<string, string>();
  for (const record of records) {
    const ids = (record.identifiers ?? []).filter(id => id.scheme === 'bibtex');
    for (const { value } of ids) {
      if (value.includes(',') || value.trim() !== value || !citationLabel('\\cite{' + value + '}')) continue;
      targets.set(value, targets.has(value) || ids.length !== 1 ? '' : record.id);
      if (ids.length === 1) keys.set(record.id, value);
    }
  }
  for (const [id, key] of keys) if (targets.get(key) !== id) keys.delete(id);
  return { records, keys, targets, style, locale, bodyStyle, byId: new Map(records.map(r => [r.id, r])),
    occurrences: new Map(occurrences.map(c => [c.id, c])) };
}

export type NoteBibliography = ReturnType<typeof noteBibliography>;

export function nativeCitationSource(citation: OmiNoteCitation, bibliography?: NoteBibliography) {
  const key = bibliography?.keys.get(citation.target);
  if (!key || citation.prefix || citation.suffix) return;
  const locator = citation.locator;
  if (locator && (!['page', 'page-range'].includes(locator.type) || !/^\d+(?:[-–]\d+)?$/.test(locator.value))) return;
  const result = '\\cite' + (locator ? '[' + locator.value + ']' : '') + '{' + key + '}';
  return citationLabel(result) ? result : undefined;
}

// Resolve only a command we can map back byte for byte. Clusters, package
// variants and unrecognised locators stay editable as literal TeX marks.
export function linkNoteCitations(notes: OmiAnnotation[], bibliography?: NoteBibliography) {
  if (!bibliography?.keys.size) return;
  const { targets, byId, style, locale } = bibliography;
  for (const note of notes) {
    if (!note.bodyContent?.includes(latexCitation)) continue;
    const doc = parseNoteBodyContent(note.bodyContent);
    if (!doc) continue;
    const citations: OmiNoteCitation[] = [];
    function link(node: NoteJsonNode): NoteJsonNode {
      if (node.type === 'text' && node.marks?.[0]?.type === latexCitation && node.text) {
        const match = /^\\cite(?:\[(\d+(?:[-–]\d+)?)\])?\{([^,{}]+)\}$/.exec(node.text);
        const target = match && targets.get(match[2]!);
        if (match && target) {
          const value = match[1];
          const citation = createNoteCitation(target, value ? { type: /[-–]/.test(value) ? 'page-range' : 'page', value } : undefined);
          if (nativeCitationSource(citation, bibliography) === node.text) {
            citations.push(citation);
            return noteCitationNode(citation, note, [byId.get(target)!], style, locale);
          }
        }
      }
      return node.content ? { ...node, content: node.content.map(link) } : node;
    }
    const rich = link(doc);
    if (citations.length) {
      note.noteCitations = citations;
      note.bodyContent = JSON.stringify(rich);
      note.body = noteBodyPlainText(rich);
    }
  }
}
