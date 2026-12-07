import { DOMParser as XmlParser, XMLSerializer as XmlSerializer } from '@xmldom/xmldom';
import type { OmiAnnotation, OmiProofingChange } from '../types/omi';

const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const W14='http://schemas.microsoft.com/office/word/2010/wordml';
const W15='http://schemas.microsoft.com/office/word/2012/wordml';
type SourceComment={id:string; body:string; paraId?:string; parentParaId?:string; done:boolean; date?:string};
const attr=(element:Element,namespace:string,name:string)=>element.getAttributeNS(namespace,name)||undefined;
const elements=(root:Document|Element,namespace:string,name:string)=>Array.from(root.getElementsByTagNameNS(namespace,name));
const validDate=(value:string|undefined)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():undefined;

/** Read comment text and explicit reply links. Never promote reviewer identities
 * into the manuscript's public author/contributor list. */
export function readWordComments(comments:Document,extended?:Document):Map<string,SourceComment>{
  const metadata=new Map<string,{parent?:string;done:boolean}>();
  if(extended)for(const item of elements(extended,W15,'commentEx')){
    const key=attr(item,W15,'paraId');
    if(key)metadata.set(key,{parent:attr(item,W15,'paraIdParent'),done:attr(item,W15,'done')==='1'});
  }
  const result=new Map<string,SourceComment>();
  for(const item of elements(comments,W,'comment')){
    const id=attr(item,W,'id');
    if(!id||result.has(id)||result.size>=10000)continue;
    const paragraphs=elements(item,W,'p');
    const body=paragraphs.map(p=>elements(p,W,'t').map(t=>t.textContent??'').join('')).join('\n');
    if(!body.trim()||body.length>65536)continue;
    const paraId=paragraphs.map(p=>attr(p,W14,'paraId')).reverse().find(id=>Boolean(id));
    const info=paraId?metadata.get(paraId):undefined;
    result.set(id,{id,body,paraId,parentParaId:info?.parent,done:info?.done??false,date:validDate(attr(item,W,'date'))});
  }
  return result;
}

interface CommentAnchor {
  blockId: string;
  text: string;
  from: number;
  to: number;
  continued: boolean;
}

/** A bounded paragraph DOM keeps monograph imports independent of the full
 * document DOM. Namespace declarations are copied from the package root. */
export function parseWordReviewXml(xml: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Invalid Word review XML.');
  return new XmlParser({ onError: () => { throw new Error('Invalid Word review XML.'); } })
    .parseFromString(xml, 'application/xml') as unknown as Document;
}

export function wordReviewParagraph(xml: string, documentXml: string): Element {
  const root = /<w:document\b[^>]*>/.exec(documentXml)?.[0] ?? '';
  const namespaces = root.match(/xmlns(?::[\w.-]+)?=(?:"[^"]*"|'[^']*')/g)?.join(' ') ?? '';
  const doc = parseWordReviewXml(`<review ${namespaces}>${xml}</review>`);
  const paragraph = elements(doc, W, 'p')[0];
  if (!paragraph) throw new Error('Missing Word review paragraph.');
  return paragraph;
}

function children(element: Element): Element[] {
  return Array.from(element.childNodes).filter((node): node is Element => node.nodeType === 1);
}

/** Stateful across paragraphs: completed ranges keep their real start anchor.
 * A range spanning blocks is attached to its first text fragment and reported
 * as approximate, since Studio comments currently have a single block target. */
export class WordCommentImporter {
  readonly seen = new Set<string>();
  approximatedRanges = false;
  private readonly active = new Map<string, CommentAnchor>();
  private readonly replies = new Map<string, SourceComment[]>();

  private readonly comments: ReadonlyMap<string, SourceComment>;

  constructor(comments: ReadonlyMap<string, SourceComment>) {
    this.comments = comments;
    for (const comment of comments.values()) if (comment.parentParaId) {
      const list = this.replies.get(comment.parentParaId) ?? [];
      list.push(comment);
      this.replies.set(comment.parentParaId, list);
    }
  }

  get hasActiveRanges(): boolean { return this.active.size > 0; }

  importParagraph(paragraph: Element, blockId: string, timestamp: string): OmiAnnotation[] {
    const result: OmiAnnotation[] = [];
    const ranges = new Map<string, CommentAnchor>();
    const references = new Set<string>();
    const fields: boolean[] = [];
    let offset = 0;
    for (const anchor of this.active.values()) anchor.continued = true;
    const append = (text: string) => {
      for (const anchor of this.active.values()) {
        // If a range starts at the end of a paragraph, anchor the first actual
        // text fragment in the following block instead of an empty selection.
        if (!anchor.text && anchor.blockId !== blockId) {
          anchor.blockId = blockId; anchor.from = offset; anchor.to = offset;
        }
        if (anchor.blockId === blockId) { anchor.text += text; anchor.to += text.length; }
      }
      offset += text.length;
    };
    const visit = (element: Element): void => {
      if (element.namespaceURI === W) {
        const name = element.localName, id = attr(element, W, 'id');
        if (['del', 'moveFrom', 'rPr', 'pPr'].includes(name)) return;
        if (name === 'commentRangeStart' && id) {
          this.active.set(id, { blockId, text: '', from: offset, to: offset, continued: false }); return;
        }
        if (name === 'commentRangeEnd' && id) {
          const anchor = this.active.get(id);
          if (anchor) ranges.set(id, anchor);
          this.active.delete(id); return;
        }
        if (name === 'commentReference' && id) { references.add(id); return; }
        if (name === 'fldChar') {
          const kind = attr(element, W, 'fldCharType');
          if (kind === 'begin') fields.push(false);
          else if (kind === 'separate' && fields.length) fields[fields.length - 1] = true;
          else if (kind === 'end') fields.pop();
          return;
        }
        if (name === 'instrText') return;
        if (name === 't') { if (!fields.includes(false)) append(element.textContent ?? ''); return; }
        if (name === 'tab') { append('\t'); return; }
        if (name === 'br' || name === 'cr') { append('\n'); return; }
      }
      for (const child of children(element)) visit(child);
    };
    visit(paragraph);
    // Point comments have a paragraph anchor but no selected text. Do not
    // invent a selection when a source range is missing or unresolved.
    for (const id of references) if (!ranges.has(id) && !this.active.has(id) && !this.seen.has(id)) {
      ranges.set(id, { blockId, text: '', from: offset, to: offset, continued: true });
    }
    const add = (comment: SourceComment, anchor: CommentAnchor, parent?: string) => {
      if (this.seen.has(comment.id)) return;
      this.seen.add(comment.id);
      const date = comment.date ?? timestamp;
      const annotation: OmiAnnotation = {
        id: crypto.randomUUID(), type: 'comment', targetBlockId: anchor.blockId,
        ...(anchor.text ? { targetText: anchor.text, targetRange: { from: anchor.from, to: anchor.to } } : {}),
        body: comment.body, renderingHint: 'popup', status: comment.done ? 'resolved' : 'open',
        visibility: 'editor_only', createdAt: date, modifiedAt: date,
        ...(comment.done ? { resolvedAt: date } : {}), ...(parent ? { replyToCommentId: parent } : {}),
      };
      result.push(annotation);
      return annotation;
    };
    for (const [id, anchor] of ranges) {
      const root = this.comments.get(id);
      if (!root || root.parentParaId) continue;
      const first = add(root, anchor);
      if (!first) continue;
      if (anchor.continued) this.approximatedRanges = true;
      const queue = [{ comment: root, annotation: first }];
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i]!;
        if (!item.comment.paraId) continue;
        for (const reply of this.replies.get(item.comment.paraId) ?? []) {
          const annotation = add(reply, anchor, item.annotation.id);
          if (annotation) queue.push({ comment: reply, annotation });
        }
      }
    }
    return result;
  }
}

/** Only simple run-level revisions can be restored by Studio's block snapshots.
 * The parser callback uses the same inline semantics as the accepted block. */
export function importWordParagraphRevision(
  paragraph: Element, blockId: string, current: string, timestamp: string,
  parseOriginal: (original: Element) => string,
): { change: OmiProofingChange; count: number } | undefined {
  const revisions = ['ins', 'del', 'rPrChange'].flatMap(name => elements(paragraph, W, name));
  if (!revisions.length) return undefined;
  const safeRun = (element: Element) => children(element).every(child => ['rPr', 't', 'delText', 'tab', 'br', 'cr'].includes(child.localName));
  const safe = children(paragraph).every(child => {
    if (['pPr', 'bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'proofErr'].includes(child.localName)) return true;
    if (child.localName === 'r') return safeRun(child);
    return ['ins', 'del'].includes(child.localName) && children(child).every(run => run.localName === 'r' && safeRun(run));
  });
  if (!safe) return undefined;
  const original = paragraph.cloneNode(true) as Element;
  for (const insertion of elements(original, W, 'ins')) insertion.parentNode?.removeChild(insertion);
  for (const deletion of elements(original, W, 'del')) {
    const parent = deletion.parentNode;
    if (!parent) continue;
    for (const run of children(deletion)) {
      for (const text of children(run).filter(child => child.localName === 'delText')) {
        const replacement = original.ownerDocument!.createElementNS(W, 'w:t');
        replacement.textContent = text.textContent;
        text.parentNode?.replaceChild(replacement, text);
      }
      parent.insertBefore(run, deletion);
    }
    parent.removeChild(deletion);
  }
  for (const change of elements(original, W, 'rPrChange')) {
    const properties = change.parentNode;
    const previous = children(change).find(child => child.localName === 'rPr');
    if (!properties?.parentNode || !previous) return undefined;
    properties.parentNode.replaceChild(previous.cloneNode(true), properties);
  }
  const before = parseOriginal(original);
  if (before === current) return undefined;
  const dates = revisions.map(item => validDate(attr(item, W, 'date'))).filter((value): value is string => Boolean(value)).sort();
  return { count: revisions.length, change: {
    id: crypto.randomUUID(), targetBlockId: blockId, before, after: current,
    status: 'pending', createdAt: dates[0] ?? timestamp, modifiedAt: timestamp,
  } };
}

export function serializeWordReviewElement(element: Element): string {
  return new XmlSerializer().serializeToString(element as unknown as Parameters<XmlSerializer['serializeToString']>[0]);
}

/** The current manuscript contains accepted text and formatting only. Previous
 * formatting belongs to the reversible review snapshot, never to current runs. */
export function acceptedWordParagraphXml(xml: string): string {
  return xml.replace(/<w:(del|moveFrom|rPrChange)\b[^>]*>[\s\S]*?<\/w:\1>/gi, '');
}

export interface WordReviewBlockLocation { id: string; sectionId: string }

/** Generated Word lists are pagination caches. When cleanup removes a commented
 * cache row, retain the private discussion at a surviving section/nearby block
 * and explicitly discard the obsolete text selection. */
export function reconcileWordReviewTargets(
  plan: import('./docxManuscriptImport').DocxManuscriptImportPlan,
  original: readonly WordReviewBlockLocation[],
): void {
  const locations = plan.sections.flatMap(section => section.blocks.map(block => ({ id: block.id, sectionId: section.id })));
  const surviving = new Set(locations.map(block => block.id));
  const orphaned = plan.annotations.filter(annotation => annotation.type === 'comment' && !surviving.has(annotation.targetBlockId));
  if (orphaned.length) {
    if (!locations.length) {
      const block = { id: crypto.randomUUID(), type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }) };
      const section = { id: crypto.randomUUID(), title: '', blocks: [block] };
      plan.sections.push(section);
      locations.push({ id: block.id, sectionId: section.id });
    }
    const source = new Map(original.map(block => [block.id, block]));
    const preceding = new Map<string, string>();
    let previous: string | undefined;
    for (const block of original) {
      if (surviving.has(block.id)) previous = block.id;
      if (previous) preceding.set(block.id, previous);
    }
    const sectionTargets = new Map<string, string>();
    for (const block of locations) if (!sectionTargets.has(block.sectionId)) sectionTargets.set(block.sectionId, block.id);
    for (const annotation of orphaned) {
      const old = source.get(annotation.targetBlockId);
      annotation.targetBlockId = (old && sectionTargets.get(old.sectionId)) || preceding.get(annotation.targetBlockId) || locations[0]!.id;
      delete annotation.targetText;
      delete annotation.targetRange;
    }
    plan.warnings.push({ code: 'word-comment-anchor-relocated', severity: 'warning',
      message: 'Comments on removed Word-generated list rows are retained at a surviving section or nearby paragraph; their cached text selections are not retained.' });
  }
  if (plan.proofing) {
    const retained = plan.proofing.changes.filter(change => surviving.has(change.targetBlockId));
    if (retained.length !== plan.proofing.changes.length) {
      plan.proofing = { ...plan.proofing, changes: retained };
      if (!plan.warnings.some(warning => warning.code === 'tracked-deletions')) plan.warnings.push({
        code: 'tracked-deletions', severity: 'warning', message: 'Tracked changes on removed generated-list cache rows cannot be restored.' });
    }
  }
  plan.stats.warnings = plan.warnings.length;
}
