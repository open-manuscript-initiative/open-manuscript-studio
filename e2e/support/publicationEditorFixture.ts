import { useStudioStore } from '../../src/app/useStudioStore';
import { createNoteAnnotation } from '../../src/model/notes';

// Vite loads this module only in the isolated Playwright page. Static imports
// finish before any synchronous fixture reads or writes are exposed.
const publicationEditor = {
  selectedLayout() {
    const { manuscript, selectedSectionId } = useStudioStore.getState();
    return manuscript.sections.find(section => section.id === selectedSectionId)?.layout;
  },
  loadFootnotes() {
    const manuscript = useStudioStore.getState().manuscript;
    const blocks = Array.from({ length: 18 }, (_, index) => ({
      id: `footnote-block-${index}`, type: 'paragraph' as const,
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: `Paragraph ${index}. ` + 'Text flows across publication pages. '.repeat(16) },
        { type: 'omiNote', attrs: { noteId: `note-${index}`, anchorId: `anchor-${index}`, label: String(index + 1), noteType: 'footnote' } },
        { type: 'text', text: ' Following text.' },
      ] }] }),
    }));
    useStudioStore.getState().loadManuscript({
      ...manuscript, title: 'Page footnotes',
      sections: [{ id: 'footnote-section', title: '', blocks }],
      annotations: blocks.map((block, index) => ({
        ...createNoteAnnotation({
          id: `note-${index}`, anchorId: `anchor-${index}`, targetBlockId: block.id,
          body: `Footnote ${index + 1}. ` + 'A note belonging to the referenced page. '.repeat(index === 17 ? 120 : 3),
        }),
        bodyContent: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: `Footnote ${index + 1}. `, marks: [{ type: 'bold' }] },
          { type: 'text', text: 'A note belonging to the referenced page. '.repeat(index === 17 ? 120 : 3), marks: [{ type: 'italic' }] },
        ] }] }),
      })),
    });
  },
  underlineFirstNote() {
    useStudioStore.setState((state) => ({ manuscript: {
      ...state.manuscript, annotations: state.manuscript.annotations.map((note) => {
        if (note.id !== 'note-0') return note;
        const content = JSON.parse(note.bodyContent!);
        content.content[0].content[0].marks = [{ type: 'omiUnderline' }];
        return { ...note, bodyContent: JSON.stringify(content) };
      }),
    } }));
  },
};

declare global {
  interface Window { __omiPublicationEditor: typeof publicationEditor }
}

window.__omiPublicationEditor = publicationEditor;
