import { PARAGRAPH_FORMAT_NAMES, normalizeParagraphValue, type ParagraphFormat } from '../model/directParagraphFormatting';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { WorkspaceDocumentIdentity } from '../workspace/documentSession';
import { volumeSelectionIsCurrent, type VolumeSelection, type VolumeSelectionOwner } from './volumeSelection';

export interface VolumeFormattingOwner extends VolumeSelectionOwner {
  readonly state: EditorState;
  readonly editable: boolean;
}
export type VolumeFormattingCommand = { readonly kind: 'mark'; readonly name: 'bold' | 'italic' | 'underline' | 'strike'; readonly enabled: boolean }
  | { readonly kind: 'paragraph'; readonly values: Readonly<Partial<Record<ParagraphFormat, unknown>>> }
  | { readonly kind: 'paragraph-style'; readonly styleId: string | null; readonly availableStyles: ReadonlyMap<string, string> };
export interface VolumeFormattingStep {
  readonly rootSectionId: string;
  readonly identity: object;
  readonly before: EditorState;
  readonly transaction: Transaction;
}
export interface VolumeFormattingPlan {
  readonly selection: VolumeSelection;
  readonly steps: readonly VolumeFormattingStep[];
}

/** Prepare all native transactions before any dispatch. Explicit set/unset
 * avoids toggling independently in mixed-format selections. This is a plan,
 * not an atomic multi-editor commit or a permission grant. */
export function planVolumeFormatting(selection: VolumeSelection, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeFormattingOwner[], command: VolumeFormattingCommand): VolumeFormattingPlan | null {
  if (!volumeSelectionIsCurrent(selection, identity, owners)) return null;
  const steps: VolumeFormattingStep[] = [];
  try {
    for (const range of selection.ranges) {
      const owner = owners.find(candidate => candidate.rootSectionId === range.rootSectionId);
      if (!owner || !owner.editable || owner.state.doc !== range.doc) return null;
      const tr = owner.state.tr;
      if (command.kind === 'mark') {
        const mark = owner.state.schema.marks[command.name === 'underline' && owner.state.schema.marks.omiUnderline ? 'omiUnderline' : command.name];
        if (!mark) return null;
        if (range.from === range.to) continue;
        let eligibleText = false;
        let unsupportedText = false;
        owner.state.doc.nodesBetween(range.from, range.to, (node, _pos, parent) => {
          if (node.isText) {
            if (parent?.type.allowsMarkType(mark)) eligibleText = true;
            else unsupportedText = true;
          }
        });
        if (unsupportedText) return null;
        if (!eligibleText) continue;
        if (command.enabled) tr.addMark(range.from, range.to, mark.create());
        else tr.removeMark(range.from, range.to, mark);
      } else {
        const patch: Record<string, unknown> = {};
        if (command.kind === 'paragraph') {
          for (const [name, raw] of Object.entries(command.values)) {
            if (!PARAGRAPH_FORMAT_NAMES.includes(name as ParagraphFormat)) return null;
            const value = raw === null ? null : normalizeParagraphValue(name as ParagraphFormat, raw);
            if (value === undefined) return null;
            patch[name] = value;
          }
        } else {
          if (command.styleId !== null && (!command.styleId || !command.availableStyles.has(command.styleId))) return null;
          patch.omiParagraphStyleId = command.styleId;
          patch.omiNextParagraphStyleId = command.styleId === null ? null : command.availableStyles.get(command.styleId) || null;
        }
        if (range.from === range.to || !Object.keys(patch).length) continue;
        let unsupported = false;
        // Limit this prototype to top-level paragraphs. Do not silently
        // change list/table semantics, nested text, or heading style identity.
        owner.state.doc.forEach((node, pos) => {
          if (pos >= range.to || pos + node.nodeSize <= range.from) return;
          if (node.type.name !== 'paragraph' || Object.keys(patch).some(key => !Object.hasOwn(node.attrs, key))) {
            unsupported = true; return;
          }
          if (Object.entries(patch).some(([key, value]) => node.attrs[key] !== value))
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch }, node.marks);
        });
        if (unsupported) return null;
      }
      if (tr.docChanged) steps.push(Object.freeze({ rootSectionId: range.rootSectionId, identity: owner.identity,
        before: owner.state, transaction: closeHistory(tr) }));
    }
    return Object.freeze({ selection, steps: Object.freeze(steps) });
  } catch { return null; }
}

/** Recheck exact states and permissions immediately before any future commit.
 * A caller must still establish multi-owner atomicity/history semantics. */
export function volumeFormattingPlanIsCurrent(plan: VolumeFormattingPlan, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeFormattingOwner[]): boolean {
  return volumeSelectionIsCurrent(plan.selection, identity, owners)
    && plan.selection.ranges.every(range => {
      const owner = owners.find(candidate => candidate.rootSectionId === range.rootSectionId);
      return Boolean(owner?.editable && owner.state.doc === range.doc);
    })
    && plan.steps.every(step => owners.some(owner => owner.rootSectionId === step.rootSectionId
      && owner.identity === step.identity && owner.state === step.before && step.transaction.before === owner.state.doc));
}

export type VolumeFormatValue<T> = { readonly kind: 'uniform'; readonly value: T }
  | { readonly kind: 'mixed' | 'unavailable' };
type DirectValue = string | number | boolean | null;

function aggregate<T>(values: readonly T[], unsupported: boolean): VolumeFormatValue<T> {
  if (unsupported || !values.length) return { kind: 'unavailable' };
  return values.every(value => Object.is(value, values[0]))
    ? { kind: 'uniform', value: values[0]! } : { kind: 'mixed' };
}

/** Read-only direct formatting state; null means inherited rather than an
 * inferred effective style. No native selection or transaction is changed. */
export function readVolumeFormattingState(selection: VolumeSelection, identity: WorkspaceDocumentIdentity,
  owners: readonly VolumeFormattingOwner[]) {
  if (!volumeSelectionIsCurrent(selection, identity, owners)) return null;
  const selected = selection.ranges.map(range => ({ range, owner: owners.find(owner => owner.rootSectionId === range.rootSectionId) }));
  if (selected.some(({ range, owner }) => !owner || owner.state.doc !== range.doc)) return null;
  const marks = ['bold', 'italic', 'underline', 'strike'] as const;
  const markState = Object.fromEntries(marks.map(name => {
    const values: boolean[] = [];
    let unsupported = false;
    for (const { range, owner } of selected) {
      if (range.from === range.to) continue;
      const mark = owner!.state.schema.marks[name === 'underline' && owner!.state.schema.marks.omiUnderline ? 'omiUnderline' : name];
      if (!mark) { unsupported = true; continue; }
      range.doc.nodesBetween(range.from, range.to, (node, _pos, parent) => {
        if (!node.isText) return;
        if (!parent?.type.allowsMarkType(mark)) { unsupported = true; return; }
        values.push(Boolean(mark.isInSet(node.marks)));
      });
    }
    return [name, aggregate(values, unsupported)];
  })) as Record<typeof marks[number], VolumeFormatValue<boolean>>;
  const paragraphKeys = [...PARAGRAPH_FORMAT_NAMES, 'omiParagraphStyleId' as const];
  const paragraphs = Object.fromEntries(paragraphKeys.map(key => {
    const values: DirectValue[] = [];
    let unsupported = false;
    for (const { range } of selected) {
      if (range.from === range.to) continue;
      range.doc.forEach((node, pos) => {
        if (pos >= range.to || pos + node.nodeSize <= range.from) return;
        if (node.type.name !== 'paragraph' || !Object.hasOwn(node.attrs, key)) { unsupported = true; return; }
        const raw: unknown = node.attrs[key];
        if (raw === null || raw === undefined) { values.push(null); return; }
        const value = key === 'omiParagraphStyleId' ? (typeof raw === 'string' && raw ? raw : undefined)
          : normalizeParagraphValue(key, raw);
        if (value === undefined) unsupported = true;
        else values.push(value);
      });
    }
    return [key, aggregate(values, unsupported)];
  })) as Record<typeof paragraphKeys[number], VolumeFormatValue<DirectValue>>;
  return { marks: markState, paragraphs, editable: selected.every(({ owner }) => owner!.editable) };
}

/** A mixed selection is explicitly enabled, never toggled independently in
 * each study. A uniform enabled selection is explicitly disabled. */
export function resolveVolumeMarkCommand(
  state: NonNullable<ReturnType<typeof readVolumeFormattingState>>,
  name: keyof typeof state.marks,
): Extract<VolumeFormattingCommand, { kind: 'mark' }> | null {
  const value = state.marks[name];
  if (!state.editable || !value || value.kind === 'unavailable') return null;
  return { kind: 'mark', name, enabled: value.kind === 'mixed' || (value.kind === 'uniform' && !value.value) };
}
