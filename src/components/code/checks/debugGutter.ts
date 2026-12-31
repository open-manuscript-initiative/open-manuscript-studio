import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, keymap } from '@codemirror/view';
import { parseLines, remapLines, toggleLine, type DebugSession } from './breakpoints';

class BreakMarker extends GutterMarker {
  readonly label: string;
  readonly type: string;
  constructor(label: string, type: string) {
    super();
    this.label = label;
    this.type = type;
  }
  toDOM() {
    const node = document.createElement('span');
    node.className = 'code-break-dot ' + this.type;
    node.title = this.label;
    return node;
  }
}

export const highlightStop = StateEffect.define<number>();
export const highlightLiveStop = StateEffect.define<number>();
function stopDecoration(effectType: typeof highlightStop, className: string) {
  return StateField.define({
    create: () => Decoration.none,
    update(value, tr) {
      if (tr.docChanged) return Decoration.none;
      for (const effect of tr.effects) {
        if (!effect.is(effectType)) continue;
        const line = effect.value;
        if (!line || line > tr.newDoc.lines) return Decoration.none;
        return Decoration.set(Decoration.line({ class: className }).range(tr.newDoc.line(line).from));
      }
      return value;
    },
    provide: field => EditorView.decorations.from(field),
  });
}
const activeStop = stopDecoration(highlightStop, 'code-paused-line');
const liveStop = stopDecoration(highlightLiveStop, 'code-live-stop');

export function debugGutter(id: string, [state, update]: DebugSession, label: string) {
  const lines = parseLines(state.lines.get(id));
  const extra = new Set(state.rows.filter(row => row.id === id).map(row => row.line));
  const empty = new BreakMarker(label, '');
  const stop = new BreakMarker(label, 'is-stop');
  const rule = new BreakMarker(label, 'is-rule');
  const toggle = (view: EditorView, pos: number) => {
    const line = view.state.doc.lineAt(pos).number;
    update(prev => toggleLine(prev, id, line));
    return true;
  };
  return [
    activeStop, liveStop, coverageLines,
    gutter({
      class: 'code-break-gutter',
      initialSpacer: () => empty,
      lineMarker(view, block) {
        const line = view.state.doc.lineAt(block.from).number;
        return lines.has(line) ? stop : extra.has(line) ? rule : empty;
      },
      domEventHandlers: {
        click(view, block, event) {
          if ((event as MouseEvent).button !== 0) return false;
          return toggle(view, block.from);
        },
      },
    }),
    keymap.of([{ key: 'F9', run: view => toggle(view, view.state.selection.main.head) }]),
    EditorView.updateListener.of(({ docChanged, changes, state, startState }) => {
      if (docChanged) update(prev => remapLines(prev, id, startState.doc, state.doc, changes));
    }),
  ];
}

export const markCoverage = StateEffect.define<[number, boolean][]>();
export const coverageLines = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects) {
      if (!effect.is(markCoverage)) continue;
      return Decoration.set(effect.value.flatMap(([n, hit]) => n > tr.newDoc.lines ? [] :
        Decoration.line({ class: hit ? 'code-line-hit' : 'code-line-miss' }).range(tr.newDoc.line(n).from)));
    }
    return value;
  },
  provide: field => EditorView.decorations.from(field),
});
