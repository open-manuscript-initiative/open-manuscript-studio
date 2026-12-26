import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

import { stageUpdateNote } from '../app/noteActions';
import { useStudioStore } from '../app/useStudioStore';
import { LatexNoteMarks } from '../editor/extensions/LatexNoteMarks';
import { citationLabel, inlineMath, displayMath, latexCitation, noteMath } from '../model/latexNoteContent';
import { NestedFootnote } from '../editor/extensions/NestedFootnote';
import { getNoteKind, buildNoteNumberMap } from '../model/notes';
import { nestedFootnote, isFootnoteNumber, maxFootnoteLevels } from '../model/footnoteNumbering';
import { stageAddNoteCitations } from '../app/noteCitationActions';
import { stageUpdateNoteRichText } from '../app/noteRichTextActions';
import { OmiCrossReferenceExtension } from '../editor/extensions/OmiCrossReferenceExtension';
import { OmiCitationExtension } from '../editor/extensions/OmiCitationExtension';
import { OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS } from '../editor/extensions/OmiRichTextExtensions';
import { useFormattingEditor } from '../editor/useFormattingEditor';
import { useTranslation } from '../i18n';
import { createNoteCitation } from '../model/noteCitations';
import {
  collectNoteCitationIds,
  createNoteBodyDocument,
  noteBodyPlainText,
  noteCitationNode,
  type NoteCitationStyleOptions,
} from '../model/noteRichText';
import type { OmiAnnotation, OmiBibliographicRecord, OmiCitationStyleId } from '../types/omi';
import { CitationPicker, type CitationPickerSelection } from './CitationPicker';

interface NoteBodyEditorProps {
  note: OmiAnnotation;
  records: readonly OmiBibliographicRecord[];
  citationStyle: OmiCitationStyleId;
  manuscriptLocale: string;
  subsequentCitationStyle?: OmiCitationStyleId;
  previouslyCitedTargets?: readonly string[];
}

export function NoteBodyEditor({
  note,
  records,
  citationStyle,
  manuscriptLocale,
  subsequentCitationStyle,
  previouslyCitedTargets,
}: NoteBodyEditorProps) {
  const { t, locale } = useTranslation();
  const canNumber = getNoteKind(note) === 'footnote' && !note.noteCustomMark;
  const start = useStudioStore(state => {
    if (!note.bodyContent?.includes(nestedFootnote)) return 0;
    const nestedStarts = new Map<string, number>();
    buildNoteNumberMap(state.manuscript, undefined, { nestedStarts });
    return nestedStarts.get(note.id) ?? 0;
  });
  const previousTargetsKey = (previouslyCitedTargets ?? []).join('\u0000');
  const styleOptions = useMemo<NoteCitationStyleOptions>(() => ({
    subsequentStyle: subsequentCitationStyle,
    previouslyCitedTargets: previousTargetsKey ? previousTargetsKey.split('\u0000') : [],
  }), [previousTargetsKey, subsequentCitationStyle]);
  const [tex, setTex] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const noteIdRef = useRef(note.id);
  const insertionPosRef = useRef<number | null>(null);
  noteIdRef.current = note.id;

  const initial = useMemo(
    () => createNoteBodyDocument(note, records, citationStyle, manuscriptLocale, styleOptions) as JSONContent,
    // Intentionally initialize once per note. External label changes are synchronized below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.id],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: false, horizontalRule: false }),
      ...OMI_CONTINUOUS_RICH_TEXT_EXTENSIONS.filter((extension) => extension.name !== 'omiBlockTypeMenu'),
      OmiCitationExtension,
      OmiCrossReferenceExtension,
      NestedFootnote,
      ...LatexNoteMarks,
    ],
    content: initial,
    editorProps: {
      attributes: {
        class: 'omi-note-rich-editor',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': t('notes.body'),
        spellcheck: 'true',
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      const json = currentEditor.getJSON() as JSONContent;
      stageUpdateNoteRichText(
        noteIdRef.current,
        JSON.stringify(json),
        noteBodyPlainText(json),
        collectNoteCitationIds(json),
      );
    },
  });

  const selected = useEditorState({ editor, selector: ({ editor: current }) => {
    if (!current) return null;
    const { $from } = current.state.selection;
    for (let depth = $from.depth; depth > 0; depth--) {
      const node = $from.node(depth);
      if (node.type.name === nestedFootnote) return { pos: $from.before(depth), number: node.attrs.number };
    }
    return null;
  } });

  function insertChild() {
    if (!editor || !editor.isEditable || !editor.state.selection.empty) return;
    const { $from, from } = editor.state.selection;
    if ($from.depth >= maxFootnoteLevels || !['paragraph', nestedFootnote].includes($from.parent.type.name)) return;
    editor.chain().focus().insertContent({ type: nestedFootnote }).setTextSelection(from + 1).run();
  }

  useFormattingEditor(editor, { noteId: note.id, onCitation: togglePicker, onNote: canNumber ? insertChild : undefined });

  useEffect(() => {
    if (!editor) return;
    // Both the footer and the note card edit the same annotation. Apply external
    // edits without writing them back or moving the current text selection.
    // A render can lag behind a second keystroke. Never replay that
    // intermediate body over the most recent local edit.
    const latest = useStudioStore.getState().manuscript.annotations.find(item => item.id === note.id);
    if (latest && (latest.bodyContent !== note.bodyContent || latest.body !== note.body)) return;
    const synchronized = editor.schema.nodeFromJSON(createNoteBodyDocument(
      note, records, citationStyle, manuscriptLocale, styleOptions,
    )).toJSON() as JSONContent;
    if (JSON.stringify(synchronized) === JSON.stringify(editor.getJSON())) return;
    const { from, to } = editor.state.selection;
    editor.commands.setContent(synchronized, { emitUpdate: false });
    const max = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
  }, [citationStyle, editor, manuscriptLocale, note, records, styleOptions]);

  function togglePicker(): void {
    if (!editor) return;
    if (!pickerOpen) insertionPosRef.current = editor.state.selection.to;
    setPickerOpen((value) => !value);
  }

  function insertCitations(selections: CitationPickerSelection[]): void {
    if (!editor || selections.length === 0) return;
    const created = selections.map((selection) =>
      createNoteCitation(selection.recordId, selection.locator),
    );
    if (!stageAddNoteCitations(note.id, created)) return;

    const nodes = created.flatMap((citation, index) => {
      const node = noteCitationNode(
        citation,
        note,
        records,
        citationStyle,
        manuscriptLocale,
      );
      return index === 0
        ? [node]
        : [{ type: 'text', text: '; ' }, node];
    });

    const maxPosition = editor.state.doc.content.size;
    const position = Math.max(1, Math.min(insertionPosRef.current ?? editor.state.selection.to, maxPosition));
    editor.chain().focus().insertContentAt(position, nodes, { updateSelection: true }).run();
    insertionPosRef.current = null;
    setPickerOpen(false);
  }

  if (!editor) return null;

  const formula = /^\\\((.+)\\\)$/.exec(tex)?.[1];
  const display = /^\\\[(.+)\\\]$/.exec(tex)?.[1];
  const math = formula ?? display;
  const kind = math && noteMath(math, !!display) ? (display ? displayMath : inlineMath) :
    citationLabel(tex) ? latexCitation : undefined;
  const insert = locale.startsWith('hu') ? 'Beszúrás' : locale.startsWith('de') ? 'Einfügen' : 'Insert';
  const copy = locale.startsWith('hu') ? ['Lábjegyzetszám', 'Belső jegyzet száma', 'Automatikus']
    : locale.startsWith('de') ? ['Fußnotennummer', 'Innere Fußnotennummer', 'Automatisch']
      : ['Footnote number', 'Nested footnote number', 'Automatic'];
  return (
    <div className="omi-note-rich-body" style={{ counterReset: 'omi-child ' + start }}>
      {canNumber && <label className="omi-note-number-field">
        {selected ? copy[1] : copy[0]}
        <input type="number" min={0} max={2147483647} step={1} placeholder={copy[2]}
          value={(selected ? selected.number : note.noteExplicitNumber) ?? ''}
          onChange={event => {
            const field = event.currentTarget;
            const number = field.value === '' ? null : field.valueAsNumber;
            if (!field.validity.valid || (number !== null && !isFootnoteNumber(number))) return;
            if (selected) {
              if (editor.state.doc.nodeAt(selected.pos)?.type.name === nestedFootnote) {
                editor.view.dispatch(editor.state.tr.setNodeAttribute(selected.pos, 'number', number));
              }
            } else stageUpdateNote(note.id, { explicitNumber: number });
          }} />
      </label>}
      <EditorContent editor={editor} />
      {canNumber && <details className="omi-note-tex">
        <summary>LaTeX</summary>
        <div>
          <input value={tex} dir="ltr" aria-label="LaTeX" spellCheck={false} maxLength={8196}
            placeholder={'\\(x^2\\)   \\[x^2\\]   \\cite[42]{key}'}
            onChange={event => setTex(event.currentTarget.value)} />
          <button type="button" disabled={!kind} onClick={() => {
            if (!kind) return;
            const index = editor.state.doc.content.size + 1;
            if (editor.chain().focus().insertContent({ type: 'text', text: math ?? tex,
              marks: [{ type: kind, attrs: { index } }] }).run()) setTex('');
          }}>{insert}</button>
        </div>
      </details>}
      {pickerOpen ? (
        <CitationPicker
          onInsert={insertCitations}
          onCancel={() => {
            insertionPosRef.current = null;
            setPickerOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
