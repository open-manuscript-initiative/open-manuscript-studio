import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { hoverTooltip, keymap, showTooltip, ViewPlugin, type EditorView, type Tooltip, type ViewUpdate } from '@codemirror/view';
import type { Help } from './symbols';
import { withinBudget, type ProjectFile } from './project';
import { CheckSession } from './workerSession';

const display = StateEffect.define<Tooltip | null>();
function tooltip(pos: number, hint: Help['hint']): Tooltip {
  return { pos, above: true, create() {
    const dom = document.createElement('div');
    dom.className = 'code-function-help';
    dom.setAttribute('role', 'tooltip');
    const label = dom.appendChild(document.createElement('code'));
    label.append(hint.prefix);
    hint.parameters.forEach((value, i) => {
      if (i) label.append(', ');
      if (hint.active === i) label.appendChild(document.createElement('strong')).textContent = value;
      else label.append(value);
    });
    label.append(hint.suffix);
    if (hint.documentation) dom.appendChild(document.createElement('div')).textContent = hint.documentation;
    return { dom };
  } };
}

function inCall(state: EditorState, pos: number) {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent!) {
    if (node.name.includes('Comment')) return false;
    if (node.name === 'ArgList' && node.parent?.name === 'CallExpression' &&
        (node.lastChild?.name !== ')' || pos < node.to)) return true;
  }
  return false;
}

export function functionHelp(filesFor: (state: EditorState) => ProjectFile[], automatic: boolean) {
  // Scope the field to these files and settings. Unrelated reconfigurations
  // (e.g. the first set of lint diagnostics) must not dismiss a manual hint.
  const tip = StateField.define<Tooltip | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(display)) return effect.value;
      return tr.docChanged || !tr.startState.selection.eq(tr.newSelection) ? null : value;
    },
    provide: field => showTooltip.from(field),
  });

  const hints = ViewPlugin.fromClass(class {
    view: EditorView;
    timer?: ReturnType<typeof setTimeout>;
    active?: AbortController;
    hovering = false;
    constructor(view: EditorView) { this.view = view; }
    cancel() {
      clearTimeout(this.timer);
      this.active?.abort();
      this.active = undefined;
      this.timer = undefined;
    }
    destroy() { this.cancel(); }
    update(update: ViewUpdate) {
      if (!update.docChanged && update.startState.selection.eq(update.state.selection) &&
          !(update.focusChanged && !update.view.hasFocus)) return;
      this.cancel();
      const { state, view } = update;
      const pos = state.selection.main.head;
      if (automatic && view.hasFocus && state.selection.main.empty && inCall(state, pos)) {
        this.timer = setTimeout(() => void this.request(pos, 'signature'), 300);
      } else if (!view.hasFocus && state.field(tip)) {
        this.timer = setTimeout(() => view.dispatch({ effects: display.of(null) }), 0);
      }
    }
    async request(position: number, mode: 'info' | 'signature', hover = false) {
      // CodeMirror retries a pending hover when diagnostics arrive. Let that
      // request supersede an earlier hover, but never interrupt a signature.
      if (hover && (this.timer || (this.active && !this.hovering))) return null;
      this.cancel();
      const { view } = this;
      const { state } = view;
      const files = filesFor(state);
      if (!withinBudget(files)) return null;
      const session = new CheckSession(true);
      this.hovering = hover;
      this.active = new AbortController();
      const { signal } = this.active;
      try {
        const response = await session.symbols({ files, position, mode }, signal);
        if (signal.aborted || view.state.doc !== state.doc || !response || !('hint' in response)) return null;
        const result = tooltip(position, response.hint);
        if (hover) return result;
        if (view.hasFocus) view.dispatch({ effects: display.of(result) });
      } finally {
        if (this.active?.signal === signal) this.active = undefined;
        session.dispose();
      }
      return null;
    }
  });
  return [tip, hints, hoverTooltip((view, pos, side) => {
    if (view.state.field(tip)) return null;
    const token = syntaxTree(view.state).resolveInner(pos, side);
    if (!/^(VariableName|PropertyName|VariableDefinition|PropertyDefinition|TypeName)$/.test(token.name)) return null;
    return view.plugin(hints)?.request(token.from, 'info', true) ?? null;
  }, { hoverTime: 500, hideOnChange: true }),
  keymap.of([
    { key: 'Ctrl-Shift-Space', run(view) {
      const pos = view.state.selection.main.head;
      void view.plugin(hints)?.request(pos, inCall(view.state, pos) ? 'signature' : 'info');
      return true;
    } },
    { key: 'Escape', run(view) {
      if (!view.state.field(tip)) return false;
      view.dispatch({ effects: display.of(null) });
      return true;
    } },
  ])];
}
