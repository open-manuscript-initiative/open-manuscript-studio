import { Node } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import { isFootnoteNumber, nestedFootnote } from '../../model/footnoteNumbering';

// Only registered in the rich note editor. It cannot create an orphan
// manuscript anchor when copied into an ordinary paragraph.
export const NestedFootnote = Node.create({
  name: nestedFootnote,
  group: 'inline',
  inline: true,
  content: 'inline*',
  isolating: true,
  defining: true,
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        handleDoubleClickOn(view, _pos, node, nodePos, event) {
          // A CSS counter is not a word boundary. Chromium can include
          // adjacent parent text when the entire child is a single word.
          if (node.type.name !== nestedFootnote || node.childCount !== 1 || !node.firstChild?.isText ||
              !/^[\p{L}\p{M}\p{N}_]+$/u.test(node.textContent) || event.button || event.shiftKey ||
              event.ctrlKey || event.metaKey || event.altKey) return false;
          const start = nodePos + 1;
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + node.content.size)));
          return true;
        },
        handleDOMEvents: {
          beforeinput(view, event) {
            // Chromium can discard the entire inline wrapper when replacing
            // all of its text. Apply that replacement to the model directly.
            if (event.isComposing || event.inputType !== 'insertText' || !event.data) return false;
            const { $from, $to } = view.state.selection;
            if ($from.parent.type.name !== nestedFootnote || !$from.sameParent($to) ||
                $from.parentOffset !== 0 || $to.parentOffset !== $to.parent.content.size) return false;
            event.preventDefault();
            view.dispatch(view.state.tr.insertText(event.data).scrollIntoView());
            return true;
          },
        },
      },
    })];
  },
  addAttributes() {
    return { number: { default: null, rendered: false } };
  },
  parseHTML() {
    return [{ tag: 'span[data-omi-nested-footnote]', getAttrs(element) {
      const raw = element.getAttribute('data-number');
      if (raw === null) return { number: null };
      return /^\d{1,10}$/.test(raw) && isFootnoteNumber(Number(raw)) ? { number: Number(raw) } : false;
    } }];
  },
  renderHTML({ node }) {
    const number = node.attrs.number;
    return ['span', { 'data-omi-nested-footnote': '', ...(isFootnoteNumber(number) && { 'data-number': String(number) }) }, 0];
  },
});
