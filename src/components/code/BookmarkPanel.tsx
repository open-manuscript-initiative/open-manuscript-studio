import { EditorView, GutterMarker, gutter } from '@codemirror/view';
import { development } from '../../i18n/development';
import { mapBookmarks, orderedBookmarks, toggleBookmark, type Bookmark, type BookmarkSession } from './bookmarks';

class Flag extends GutterMarker {
  readonly title: string;
  constructor(title: string) { super(); this.title = title; }
  toDOM() {
    const node = document.createElement('span');
    node.className = 'code-bookmark-flag';
    node.title = this.title;
    return node;
  }
}

export function bookmarkGutter(id: string, [marks, setMarks]: BookmarkSession, title: string) {
  const flags = new Map(marks.filter(mark => mark.id === id).map(mark => [mark.line, new Flag(mark.label || title)]));
  return [
    gutter({
      class: 'code-bookmark-gutter', renderEmptyElements: true,
      lineMarker: (view, block) => flags.get(view.state.doc.lineAt(block.from).number) ?? null,
      domEventHandlers: {
        click(view, block, event) {
          if ((event as MouseEvent).button !== 0) return false;
          const line = view.state.doc.lineAt(block.from).number;
          setMarks(prev => toggleBookmark(prev, id, line));
          return true;
        },
      },
    }),
    EditorView.updateListener.of(({ docChanged, changes, state, startState }) => {
      if (docChanged) setMarks(prev => mapBookmarks(prev, id, startState.doc, state.doc, changes));
    }),
  ];
}

export function BookmarkPanel({ session, lang, files, line, busy, go }: {
  session: BookmarkSession; lang: string; files: { id: string; name: string }[]; line: number;
  busy: boolean; go: (mark: Bookmark) => void;
}) {
  const copy = development(lang);
  const [marks, setMarks] = session;
  const current = files[0]!.id;
  const marked = marks.some(mark => mark.id === current && mark.line === line);
  return <section className="code-local" aria-label={copy.bookmarks}>
    <p>{copy.bookmarkHint}</p>
    <fieldset disabled={busy}>
      <button type="button" onClick={() => setMarks(prev => toggleBookmark(prev, current, line))}>
        {marked ? copy.removeMark : copy.addMark} · {line}
      </button>
      {orderedBookmarks(marks, files).map(mark => {
        const location = files.find(file => file.id === mark.id)!.name + ':' + mark.line;
        return <div key={JSON.stringify([mark.id, mark.line])}>
          <button type="button" onClick={() => go(mark)}>{location}</button>
          <input value={mark.label} placeholder={copy.markName} aria-label={copy.markName + ' · ' + location}
            maxLength={96} onChange={event => {
              const label = event.target.value;
              setMarks(prev => prev.map(item => item === mark ? { ...item, label } : item));
            }} />
          <button type="button" aria-label={copy.removeMark + ' · ' + location}
            onClick={() => setMarks(prev => prev.filter(item => item !== mark))}>×</button>
        </div>;
      })}
    </fieldset>
  </section>;
}
