import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { closeHoverTooltip, hoverTooltip, keymap, showTooltip, ViewPlugin, type EditorView, type Tooltip, type ViewUpdate } from '@codemirror/view';
import type { Help } from './symbols';
import { editorTools } from '../../../i18n/editorTools';
import type { CodeLanguage } from '../../../model/codeFiles';
import { scripts, withinBudget, type ProjectFile } from './project';
import { nameAt } from './callContext';
import { CheckSession } from './workerSession';

type Tip = Tooltip & { cycle?: (step: number) => boolean };
const display = StateEffect.define<Tip | null>();
function tooltip(pos: number, help: Help, lang: string, files: ProjectFile[], end?: number): Tip {
  const hints = [help.hint, ...(help.overloads ?? [])];
  const locations = hints.map(({ origin }) => {
    if (!origin) return '';
    const file = files[origin.index]!;
    let line = 1;
    for (let i = 0; i < origin.from; i++) if (file.source[i] === '\n') line++;
    return file.name + ':' + line;
  });
  const tip: Tip = { pos, end, above: true, create(view) {
    const dom = document.createElement('div');
    dom.className = 'code-function-help';
    dom.setAttribute('role', 'tooltip');
    const counter = document.createElement('span');
    if (hints.length > 1) {
      const copy = editorTools(lang);
      const nav = dom.appendChild(document.createElement('nav'));
      const button = (step: number, title: string) => {
        const control = nav.appendChild(document.createElement('button'));
        control.type = 'button';
        control.textContent = step < 0 ? '‹' : '›';
        control.setAttribute('aria-label', title);
        control.title = title + (step < 0 ? ' (Alt+PageUp)' : ' (Alt+PageDown)');
        control.onmousedown = event => event.preventDefault();
        control.onclick = () => tip.cycle?.(step);
      };
      button(-1, copy.previousOverload);
      nav.append(counter);
      button(1, copy.nextOverload);
    }
    const label = dom.appendChild(document.createElement('code'));
    const docs = dom.appendChild(document.createElement('div'));
    const location = dom.appendChild(document.createElement('small'));
    let index = 0;
    function render() {
      const hint = hints[index]!;
      counter.textContent = (index + 1) + ' / ' + hints.length;
      label.replaceChildren(hint.prefix);
      hint.parameters.forEach((value, i) => {
        if (i) label.append(hint.separator ?? ', ');
        if (hint.active === i) label.appendChild(document.createElement('strong')).textContent = value;
        else label.append(value);
      });
      label.append(hint.suffix);
      docs.textContent = hint.documentation;
      docs.hidden = !hint.documentation;
      location.textContent = locations[index]!;
      location.hidden = !locations[index];
      dom.scrollTop = 0;
    }
    render();
    if (hints.length > 1) tip.cycle = step => {
      index = (index + step + hints.length) % hints.length;
      render();
      view.requestMeasure();
      return true;
    };
    return { dom };
  } };
  return tip;
}

function inCall(state: EditorState, pos: number, language: CodeLanguage) {
  if (!scripts.includes(language) && language !== 'python') {
    // Cheap gate only. The worker handles quotes, nesting and command syntax.
    const recent = state.sliceDoc(Math.max(0, pos - 8192), pos);
    if (language === 'shell' || language === 'powershell') return /\S[ \t]/.test(recent.slice(recent.lastIndexOf('\n') + 1));
    if (!recent.includes('(')) return false;
    let closed = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      const c = recent[i]!;
      if (c === ')') closed++;
      if (c === '(') {
        if (!closed) return true;
        closed--;
      }
      // Quotes and comment markers may hide delimiters. Defer to the worker.
      if (closed && /["'\x60/#*-]/.test(c)) return true;
    }
    return false;
  }
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent!) {
    if (node.name.includes('Comment')) return false;
    if (node.name === 'ArgList' && node.parent?.name === 'CallExpression' &&
        (node.lastChild?.name !== ')' || pos < node.to)) return true;
  }
  return false;
}

export function functionHelp(filesFor: (state: EditorState) => ProjectFile[], automatic: boolean, language: CodeLanguage, lang: string) {
  // Scope the field to these files and settings. Unrelated reconfigurations
  // (e.g. the first set of lint diagnostics) must not dismiss a manual hint.
  const tip = StateField.define<Tip | null>({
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
      if (automatic && view.hasFocus && state.selection.main.empty && inCall(state, pos, language)) {
        this.timer = setTimeout(() => void this.request(pos, 'signature'), 300);
      } else if (!view.hasFocus && state.field(tip)) {
        this.timer = setTimeout(() => view.dispatch({ effects: display.of(null) }), 0);
      }
    }
    async request(position: number, mode: 'info' | 'signature', hover = false, end?: number) {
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
        const current = filesFor(view.state);
        if (current.length !== files.length || current.some((file, i) => file.source !== files[i]?.source ||
            file.name !== files[i]?.name || file.language !== files[i]?.language)) return null;
        const result = tooltip(position, response, lang, files, end);
        if (hover) return result;
        if (view.hasFocus) view.dispatch({ effects: [closeHoverTooltip(hoverHelp), display.of(result)] });
      } finally {
        if (this.active?.signal === signal) this.active = undefined;
        session.dispose();
      }
      return null;
    }
  });
  const hoverHelp = hoverTooltip((view, pos, side) => {
    if (view.state.field(tip)) return null;
    if (scripts.includes(language) || language === 'python') {
      const token = syntaxTree(view.state).resolveInner(pos, side);
      if (!/^(VariableName|PropertyName|VariableDefinition|PropertyDefinition|TypeName)$/.test(token.name)) return null;
      return view.plugin(hints)?.request(token.from, 'info', true, token.to) ?? null;
    }
    const offset = Math.max(0, pos - 129);
    const token = nameAt(view.state.sliceDoc(offset, Math.min(view.state.doc.length, pos + 129)), pos - offset, language, side);
    return token ? view.plugin(hints)?.request(offset + token.start, 'info', true, offset + token.end) ?? null : null;
  }, { hoverTime: 500, hideOnChange: true });

  const current = (view: EditorView) => view.state.field(tip) ?? view.state.field(hoverHelp.active)[0] as Tip | undefined;
  return [tip, hints, hoverHelp, keymap.of([
    { key: 'Ctrl-F1', run(view) {
      void view.plugin(hints)?.request(view.state.selection.main.head, 'info');
      return true;
    } },
    { key: 'Ctrl-Shift-Space', run(view) {
      const pos = view.state.selection.main.head;
      void view.plugin(hints)?.request(pos, inCall(view.state, pos, language) ? 'signature' : 'info');
      return true;
    } },
    { key: 'Alt-PageUp', run: view => current(view)?.cycle?.(-1) ?? false },
    { key: 'Alt-PageDown', run: view => current(view)?.cycle?.(1) ?? false },
    { key: 'Escape', run(view) {
      view.plugin(hints)?.cancel();
      if (!current(view)) return false;
      view.dispatch({ effects: [closeHoverTooltip(hoverHelp), display.of(null)] });
      return true;
    } },
  ])];
}
