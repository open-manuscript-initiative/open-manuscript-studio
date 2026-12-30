import { walkManuscriptStructure } from '../../model/manuscriptTreeTraversal';
import { normalizeProofingState } from '../../model/proofing';
import type { ReviewManuscriptSnapshot } from '../../services/peerReviewApi';
import type { OmiManuscript, OmiAnnotation, PendingProofingComment } from '../../types/omi';
import type { OjsLaunchPayload } from './importOjsLaunch';

const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim();

function uniquePositions(texts: string[]): Map<string, number | undefined> {
  const positions = new Map<string, number | undefined>();
  texts.forEach((text, index) => {
    if (text) positions.set(text, positions.has(text) ? undefined : index);
  });
  return positions;
}

/** A paired Word file may include the review document's front matter.
 * Trust positions only after verifying the sequence, never by ordinal alone. */
function snapshotPositions(snapshot: ReviewManuscriptSnapshot, paragraphs: string[]) {
  const rows = snapshot.blocks.flatMap(block => {
    if ('text' in block && normalize(block.text)) return [{ id: block.id, text: normalize(block.text) }];
    if (block.type === 'chart' && block.title) return [{ id: undefined, text: normalize(block.title) }];
    return [];
  });
  const front = [snapshot.title, snapshot.authors?.map(author => author.name).join(', '),
    snapshot.subtitle, snapshot.abstract, snapshot.keywords?.join('; ')].map(value => normalize(value ?? '')).filter(Boolean);
  const offset = paragraphs.length - rows.length;
  const aligned = (offset === 0 || (offset === front.length && front.every((text, i) => text === paragraphs[i])))
    && rows.every((row, i) => row.text === paragraphs[i + offset]);
  const uniqueRows = uniquePositions(rows.map(row => row.text));
  const uniqueParagraphs = uniquePositions(paragraphs);
  const positions = new Map<string, number | undefined>();
  rows.forEach(({ id, text }, index) => {
    if (!id) return;
    const position = aligned ? index + offset
      : uniqueRows.get(text) === index ? uniqueParagraphs.get(text) : undefined;
    positions.set(id, positions.has(id) ? undefined : position);
  });
  return positions;
}

function plainText(content: string): string {
  if (!content.trimStart().startsWith('{')) return content;
  function text(value: unknown): string {
    if (!value || typeof value !== 'object') return '';
    const node = value as { text?: string; content?: unknown[] };
    return node.text ?? (node.content ?? []).map(text).join('');
  }
  try { return text(JSON.parse(content)); } catch { return content; }
}

/** Resolve once, after structured transformations have assigned final block IDs. */
export function applyOjsReviewAnnotations(
  manuscript: OmiManuscript, launch: OjsLaunchPayload, paragraphBlockIds: ReadonlyMap<number, string>,
  mergedBlocks: ReadonlyMap<string, string> = new Map(),
): OmiManuscript {
  const source = launch.sourceDocument;
  const snapshot = source?.reviewSnapshot;
  const notes = snapshot ? snapshot.annotations : source?.reviewAnnotations;
  if (!notes?.length) return manuscript;

  const paragraphs = (source?.paragraphs ?? []).map(p => normalize(p.text ?? ''));
  const byId = snapshot && snapshotPositions(snapshot, paragraphs);
  const unique = uniquePositions(paragraphs);
  const finalBlocks = new Map<string, string>();
  for (const item of walkManuscriptStructure(manuscript.sections)) {
    if (item.kind === 'block' && !item.block.visual) finalBlocks.set(item.block.id, plainText(item.block.content));
  }

  const imported: OmiAnnotation[] = [];
  const pending: PendingProofingComment[] = [];
  for (const note of notes) {
    const index = 'targetBlockId' in note
      ? note.anchorStatus === 'unresolved' ? undefined : byId?.get(note.targetBlockId)
      : note.paragraphIndex ?? unique.get(normalize(note.paragraphText));
    const sourceId = index === undefined ? undefined : paragraphBlockIds.get(index);
    const mergedId = sourceId && mergedBlocks.get(sourceId);
    const targetBlockId = mergedId ?? sourceId;
    const plain = targetBlockId && finalBlocks.get(targetBlockId);
    const expected = index === undefined ? undefined : paragraphs[index];
    const comment = {
      id: `ojs-review-${note.id}`, type: 'comment' as const, targetText: note.targetText, body: note.body,
      renderingHint: 'popup' as const, status: note.status,
      visibility: 'visibility' in note && note.visibility === 'author_and_editor' ? 'author_and_editor' as const : 'editor_only' as const,
      ...(note.createdAt ? { createdAt: note.createdAt } : {}),
      ...('modifiedAt' in note && note.modifiedAt ? { modifiedAt: note.modifiedAt } : {}),
      ...(note.replyToCommentId ? { replyToCommentId: `ojs-review-${note.replyToCommentId}` } : {}),
    };
    if (!targetBlockId || !plain || !expected ||
        ('paragraphText' in note && normalize(note.paragraphText) !== expected) ||
        (mergedId ? !normalize(plain).includes(expected) : normalize(plain) !== expected)) {
      pending.push({ ...comment, anchorStatus: 'unresolved',
        ...('targetBlockId' in note ? { sourceBlockId: note.targetBlockId } : {}) });
      continue;
    }
    const start = 'targetStart' in note ? note.targetStart : undefined;
    const exact = !mergedId && start !== undefined && Number.isSafeInteger(start) && start >= 0 &&
      note.targetText && plain.slice(start, start + note.targetText.length) === note.targetText;
    imported.push({ ...comment, targetBlockId,
      ...(exact ? { targetRange: { from: start, to: start + note.targetText.length } } : {}) });
  }
  return {
    ...manuscript, annotations: [...manuscript.annotations, ...imported],
    ...(pending.length ? { proofing: { ...normalizeProofingState(manuscript.proofing), pendingComments: pending } } : {}),
  };
}
