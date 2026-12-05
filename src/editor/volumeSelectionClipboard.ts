import { DOMSerializer } from '@tiptap/pm/model';
import type { VolumeSelection } from './volumeSelection';

export interface VolumeClipboardPayload {
  readonly text: string;
  readonly html: string;
}

/** Serialize selected model fragments rather than live editor DOM (which may
 * contain controls, pagination widgets and decorations). Canonical order is
 * independent of gesture direction. No editor state or clipboard is mutated. */
export function buildVolumeClipboard(selection: VolumeSelection, document: Document): VolumeClipboardPayload | null {
  try {
    const container = document.createElement('div');
    const parts: string[] = [];
    for (const range of selection.ranges) {
      if (range.from === range.to) continue;
      const slice = range.doc.slice(range.from, range.to);
      const serializer = DOMSerializer.fromSchema(range.doc.type.schema);
      const fragment = serializer.serializeFragment(slice.content, { document });
      container.appendChild(fragment);
      parts.push(range.doc.textBetween(range.from, range.to, '\n', '\uFFFC'));
    }
    if (!parts.length) return null;
    // Do not export structural identities or editing controls into other editors.
    for (const element of container.querySelectorAll('*')) {
      for (const attr of Array.from(element.attributes)) {
        if (attr.name.startsWith('data-') || attr.name.startsWith('on')
          || ['id', 'contenteditable', 'draggable', 'tabindex'].includes(attr.name)) element.removeAttribute(attr.name);
      }
    }
    for (const element of container.querySelectorAll('script, iframe, object, embed, button, input, textarea, select')) element.remove();
    return { text: parts.join('\n\n'), html: container.innerHTML };
  } catch { return null; }
}

export function isVolumeCopyShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>): boolean {
  return event.key.toLowerCase() === 'c' && event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && !event.isComposing;
}

/** Synchronous ClipboardEvent path; browser owns permission and delivery. */
export function writeVolumeClipboard(event: Pick<ClipboardEvent, 'clipboardData' | 'preventDefault'>,
  payload: VolumeClipboardPayload): boolean {
  if (!event.clipboardData) return false;
  try {
    event.clipboardData.setData('text/plain', payload.text);
    event.clipboardData.setData('text/html', payload.html);
    event.preventDefault();
    return true;
  } catch { return false; }
}
