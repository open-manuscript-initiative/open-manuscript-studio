import { isWordBookmarkName } from '../model/namedAnchors';
import { cellFieldCode, type CellFeature, type WordCells, type WordCellControl, type WordCellChange } from '../model/wordCellContent';
import type { OmiAnnotation } from '../types/omi';
import type { WordCommentImporter } from './docxReviewImport';
import { descendants, type cellMediaReader, type CellMedia } from './wordCellMedia';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const attr = (node: Element | undefined, key: string) => node?.getAttributeNS(W, key) ?? '';
const child = (node: Element | undefined, key: string) => node && Array.from(node.children).find(c => c.localName === key);
const value = (node: Element | undefined, key: string) => attr(child(node, key), 'val').slice(0, 256);

export interface TableServices {
  media: ReturnType<typeof cellMediaReader>;
  comments: WordCommentImporter;
  privateNotes: OmiAnnotation[];
  importedAt: string;
  bookmark: (name: string, blockId: string, path: string) => string | undefined;
  warn: (code: string) => void;
}

function control(node: Element): WordCellControl {
  const props = child(node, 'sdtPr');
  const list = child(props, 'dropDownList') ?? child(props, 'comboBox');
  const checkbox = child(props, 'checkbox');
  const type = list ? (list.localName === 'comboBox' ? 'comboBox' : 'dropDownList')
    : child(props, 'date') ? 'date' : checkbox ? 'checkbox' : child(props, 'text') ? 'text' : 'rich';
  return {
    type, title: value(props, 'alias'), tag: value(props, 'tag'),
    ...(checkbox ? { checked: /^(1|true|on)$/i.test(child(checkbox, 'checked')?.getAttribute('w14:val') ?? '') } : {}),
    ...(list ? { choices: descendants(list, 'listItem').slice(0, 256).map(item => ({
      label: attr(item, 'displayText').slice(0, 256), value: attr(item, 'value').slice(0, 256),
    })) } : {}),
  };
}

/** The plain text in each cell stays editable. Typed ranges retain Word
 * semantics without storing executable markup, reviewer names or live links
 * to package members. Positions are relative to the cell, not to the book. */
export async function prepareWordCells(table: Element, blockId: string, services: TableServices) {
  const cells: WordCells = {};
  const objects = new WeakMap<Element, CellMedia>();
  const controls = new WeakMap<Element, WordCellControl>();
  for (const item of descendants(table, 'sdt').reverse()) {
    const parent = item.parentNode as Element | null, contents = child(item, 'sdtContent');
    if (!parent || !contents || !['tc', 'tbl', 'tr'].includes(parent.localName ?? '')) continue;
    const info = control(item);
    for (const p of descendants(contents, 'p')) controls.set(p, info);
    for (const part of Array.from(contents.children)) parent.insertBefore(part, item);
    parent.removeChild(item);
  }
  // Replace a non-text atom with its readable projection before the shared
  // inline parser runs. Never append a second picture after the table.
  for (const el of descendants(table, '*').filter(e => ['drawing', 'pict', 'object', 'oMath'].includes(e.localName))) {

    // Ignore artwork hidden inside removed runs or an outer drawing.
    const parent = el.parentNode as Element | null;
    if (!parent) continue;
    let owner: Element | null = parent;
    while (owner && owner !== table && !['del', 'moveFrom', 'drawing', 'pict', 'object'].includes(owner.localName)) {
      owner = owner.parentNode as Element | null;
    }
    if (owner !== table) continue;
    const media = await services.media(el);
    const doc = el.ownerDocument!;
    const t = doc.createElementNS(W, 'w:t');
    t.textContent = media.label;
    objects.set(t, media);
    if (parent.localName === 'r') parent.replaceChild(t, el);
    else {
      const run = doc.createElementNS(W, 'w:r');
      run.appendChild(t);
      parent.replaceChild(run, el);
    }
  }

  // Word normally stores generated lists as a complex field across several
  // result paragraphs. Keep the end within its own cell, including nested tables.
  let pendingList: { owner: string; paragraph: number; feature: Extract<CellFeature, {kind: 'field'}> } | undefined;
  function capture(p: Element, path: string) {
    const owner = path.slice(0, path.lastIndexOf('/') + 1);
    const paragraph = Number(path.slice(owner.length));
    if (pendingList?.owner !== owner) pendingList = undefined;
    const closedLists: Array<{ feature: Extract<CellFeature, {kind: 'field'}>; paragraphs: number; offset: number }> = [];
    const features: CellFeature[] = [];
    let text = '';
    const bookmarks = new Map<string, { name: string; start: number }>();
    const stack: Array<{ code: string; start: number; result: boolean }> = [];
    const note = (id: string, body: string, start: number, extra: Partial<OmiAnnotation>) => {
      services.privateNotes.push({ id, type: 'editorial', body, wordCellPath: path, targetBlockId: blockId,
        visibility: 'editor_only', renderingHint: 'hidden', createdAt: services.importedAt, modifiedAt: services.importedAt,
        targetRange: { from: start, to: text.length }, ...extra });
    };
    const field = (code: string, start: number) => {
      const local = /^\s*HYPERLINK\s+\\l\s+"?([A-Za-z_][A-Za-z_0-9]{0,39})"?\s*$/i.exec(code);
      if (local && isWordBookmarkName(local[1])) {
        features.push({ kind: 'link', name: local[1], start, end: text.length });
        return;
      }
      const safe = cellFieldCode(code);
      if (safe) features.push({ kind: 'field', code: safe, start, end: text.length });
      else if (/^\s*(?:REF|PAGEREF|NOTEREF|TOC|INDEX|CITATION|SEQ)\b/i.test(code)) services.warn('word-cell-field-text');
    };
    const visit = (el: Element) => {
      const name = el.localName, start = text.length;
      const children = () => { for (const c of Array.from(el.children)) visit(c); };
      if (name === 'pPr' || name === 'rPr' || name === 'sdtPr' || name === 'sdtEndPr') return;
      if (name === 'fldChar') {
        const action = attr(el, 'fldCharType');
        if (action === 'begin') stack.push({ code: '', start, result: false });
        if (action === 'separate' && stack.length) stack.at(-1)!.result = true;
        if (action === 'end') {
          const done = stack.pop();
          if (done) field(done.code, done.start);
          else if (pendingList) {
            closedLists.push({ feature: pendingList.feature, paragraphs: paragraph - pendingList.paragraph, offset: text.length });
            pendingList = undefined;
          }
        }
        return;
      }
      if (name === 'instrText') {
        if (stack.length) stack.at(-1)!.code += el.textContent ?? '';
        return;
      }
      if (name === 'bookmarkStart') {
        bookmarks.set(attr(el, 'id'), { start, name: attr(el, 'name') });
        return;
      }
      if (name === 'bookmarkEnd') {
        const item = bookmarks.get(attr(el, 'id'));
        if (item) {
          bookmarks.delete(attr(el, 'id'));
          const id = services.bookmark(item.name, blockId, path);
          if (id) features.push({ kind: 'bookmark', id, start: item.start, end: start });
        }
        return;
      }
      if (name === 't' && el.namespaceURI === W) {
        if (stack.some(f => !f.result)) return;
        text += el.textContent ?? '';
        const media = objects.get(el);
        if (media?.object) {
          features.push({ ...media.object, start, end: text.length });
          if (media.attachment && media.object.kind === 'embedding') note(media.object.id, media.label, start, { wordCellAttachment: media.attachment });
        }
        return;
      }
      if (name === 'tab') { text += '\t'; return; }
      if (name === 'br' || name === 'cr') { text += '\n'; return; }
      if (name === 'footnoteReference' || name === 'endnoteReference') { text += '\uFFFC'; return; }
      const removed = name === 'del' || name === 'moveFrom';
      if (!removed) children();
      const end = text.length;
      if (name === 'fldSimple') field(attr(el, 'instr'), start);
      if (name === 'sdt') features.push({ kind: 'control', control: control(el), start, end });
      if (name === 'hyperlink' && isWordBookmarkName(attr(el, 'anchor'))) features.push({ kind: 'link', name: attr(el, 'anchor'), start, end });
      const change = name === 'r' ? child(child(el, 'rPr'), 'rPrChange') : undefined;
      if (removed || name === 'moveTo' || name === 'ins' || change) {
        const kind = (change ? 'rPrChange' : name) as WordCellChange;
        const previous = change && Array.from(child(change, 'rPr')?.children ?? [])
          .filter(n => ['b', 'i', 'u', 'strike', 'smallCaps'].includes(n.localName) && !/^(?:off|false|0)$/.test(attr(n, 'val'))).map(n => n.localName);
        const body = removed ? descendants(el, '*').filter(n => n.localName === 'delText' || n.localName === 't')
          .map(n => n.textContent).join('') : text.slice(start, end);
        const id = crypto.randomUUID();
        note(id, body, start, { wordCellChange: { kind, ...(previous ? { previous } : {}) } });
        features.push({ kind: 'review', id, start, end });
      }
    };
    visit(p);
    for (const item of bookmarks.values()) {
      const id = services.bookmark(item.name, blockId, path);
      if (id) features.push({ kind: 'bookmark', id, start: item.start, end: text.length });
      services.warn('word-bookmark-range-approximated');
    }
    for (const closedList of closedLists) closedList.feature.through = { paragraphs: closedList.paragraphs, offset: closedList.offset, text };
    for (const pending of stack) {
      const code = cellFieldCode(pending.code);
      if (!code || !pending.result || !/^(?:TOC|INDEX)\b/i.test(code)) continue;
      const feature: Extract<CellFeature, {kind: 'field'}> = { kind: 'field', code, start: pending.start, end: text.length };
      features.push(feature);
      pendingList = { owner, paragraph, feature };
    }
    const wrapper = controls.get(p);
    if (wrapper) features.push({ kind: 'control', control: wrapper, start: 0, end: text.length });
    for (const comment of services.comments.importParagraph(p, blockId, services.importedAt)) {
      services.privateNotes.push(comment);
      if (comment.targetBlockId !== blockId) continue;
      comment.wordCellPath = path;
      features.push({ kind: 'review', id: comment.id, start: comment.targetRange?.from ?? 0, end: comment.targetRange?.to ?? 0 });
    }
    if (features.length) cells[path] = { text, features };
    return !!features.length;
  }
  return { cells, capture };
}
