import type { OmiBlock, OmiSection } from '../types/omi';
import type { OmiGeneratedListDefinition } from '../model/generatedLists';
import type { DocxImportWarning } from '../model/docxImport';
import { wordIndexMarker } from '../model/indexing';
import { sequenceInstruction, validCaptionLabel, validSequenceResult } from '../model/wordSequence';
import { collectWordFields } from './docxIndexImport';

export function importWordSequences(block: OmiBlock, xml: string, warnings: DocxImportWarning[]) {
  if (!/<w:(?:instrText|fldSimple)\b/i.test(xml)) return;
  const { fields, text } = collectWordFields(xml, true);
  for (const field of fields) {
    if (!/^\s*SEQ\b/i.test(field.instruction)) continue;
    const instruction = sequenceInstruction(field.instruction);
    const cached = field.endOffset === undefined ? '' : text.slice(field.offset, field.endOffset);
    if (!instruction || field.endOffset === undefined || !validSequenceResult(cached)) {
      warnings.push({ code: 'word-sequence-flattened', severity: 'warning',
        message: 'A Word SEQ field could only be imported as its displayed text.' });
      continue;
    }
    // A wording change after the separator must not invalidate the number.
    // Keep its left context and one trailing character to detect a changed digit.
    const marker = wordIndexMarker(text.slice(0, field.offset + cached.length + 1), field.offset);
    (block.wordSequences ??= []).push({ instruction, cached, marker });
  }
}

export function recordCaptionPosition(positions: Map<string, string>, label: string | undefined, sections: OmiSection[]) {
  if (!label || positions.has(label)) return;
  const last = sections.at(-1);
  positions.set(label, last?.blocks.at(-1)?.id ?? last?.id ?? '');
}

/** Keep the source position, never the source pagination cache. */
export function wordCaptionLists(definitions: OmiGeneratedListDefinition[] | undefined, warnings: string[],
  escape: (text: string) => string) {
  const pending = new Map<string, string[]>();
  for (const definition of Array.isArray(definitions) ? definitions : []) {
    const source = definition?.source;
    if (source?.format !== 'docx-field' || !['figures','tables'].includes(definition.kind)) continue;
    const label = source.captionLabel;
    if (!validCaptionLabel(label)) {
      warnings.push('A Word caption list with an unsupported sequence label could not be exported.');
      continue;
    }
    const original = typeof source.instruction === 'string' ? source.instruction.slice(0, 1024) : '';
    const flags = ['h','z','n'].filter(flag => new RegExp('(?:^|\\s)\\\\' + flag + '(?=\\s+\\\\|\\s*$)','i').test(original));
    const code = ['TOC', ...flags.map(flag => '\\' + flag), '\\c "' + label + '"'].join(' ');
    const field = '<w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>'
      + '<w:r><w:instrText xml:space="preserve"> ' + escape(code) + ' </w:instrText></w:r>'
      + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
      // Writer discards complex caption lists without a result run. A preserved
      // space keeps the list editable without retaining obsolete page numbers.
      + '<w:r><w:t xml:space="preserve"> </w:t></w:r>'
      + '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
    const key = source.afterBlockId ?? '';
    const group = pending.get(key) ?? [];
    group.push(field);
    pending.set(key, group);
  }
  return {
    after(id: string) {
      const fields = pending.get(id);
      pending.delete(id);
      return fields ?? [];
    },
    remaining() {
      if (pending.size) warnings.push('A Word caption list lost its original position and was placed after the body.');
      return Array.from(pending.values()).flat();
    },
  };
}
