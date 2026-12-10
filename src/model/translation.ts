import { buildStructuredTranslationPlan } from '../integrations/structuredExternalContent.ts';
import type { TranslationSegment } from '../services/integrationExecutionApi';
import type { OmiBlock, OmiManuscript, OmiSection } from '../types/omi';
import { normalizeManuscriptLanguageTag } from './manuscriptLanguage.ts';
import { sha256HexSync } from './stateDigest.ts';

/** Experimental Studio profile; OMI-SPEC-170 is Draft, not a frozen wire contract. */
export const TRANSLATION_EXTENSION = 'urn:omi:studio:translation:1' as const;
const LEGACY_TRANSLATION_PROFILE = 'studio-translation-0.1';
export const TRANSLATION_PROFILE = 'studio-translation-0.2' as const;
export function isKnownTranslationProfile(profile: unknown): boolean {
  return profile === TRANSLATION_PROFILE || profile === LEGACY_TRANSLATION_PROFILE;
}
export interface TranslationTargetUnit { id: string; text: string }
interface TranslationReview {
  reviewedAt: string;
  reviewedByAgentId?: string;
  // Old single-text approvals have no sequence binding.
  binding?: { sourceRevisionId: string; contextDigest: string; targetSequenceDigest: string };
}
export type TranslationEdit = Partial<Pick<TranslationAlignment, 'targetText' | 'targetUnits' | 'notes' | 'equivalence' | 'status'>>;
export type TranslationScope = { kind: 'manuscript' | 'section' | 'block'; id: string };
export type TranslationEquivalence = 'unassessed' | 'equivalent' | 'adapted';
export type TranslationFreshness = 'current' | 'stale' | 'missing';
export interface TranslationOrigin {
  method: 'human' | 'machine';
  provider?: string;
  actorAgentId?: string;
  createdAt: string;
}
export interface TranslationAlignment {
  id: string;
  sourceAnchor: string;
  sourceObjectId: string;
  sourceText: string;
  sourceFingerprint: string;
  targetText: string;
  targetUnits?: TranslationTargetUnit[];
  reviews?: TranslationReview[];
  status: 'draft' | 'reviewed';
  equivalence: TranslationEquivalence;
  notes: string;
  origin: TranslationOrigin;
  modifiedAt: string;
  lastEditorAgentId?: string;
  reviewedByAgentId?: string;
  reviewedAt?: string;
}
export interface ManuscriptTranslation {
  id: string;
  sourceManuscriptId: string;
  sourceRevisionId: string;
  sourceLanguage: string;
  targetLanguage: string;
  scope: TranslationScope;
  createdAt: string;
  modifiedAt: string;
  alignments: TranslationAlignment[];
  archivedAlignments: TranslationAlignment[];
}
export interface TranslationModel {
  profile: typeof TRANSLATION_PROFILE | typeof LEGACY_TRANSLATION_PROFILE;
  variants: ManuscriptTranslation[];
}
export interface TranslationUnit {
  anchor: string;
  objectId: string;
  text: string;
  fingerprint: string;
}

/** Source snapshots include the whole addressed object to invalidate shifted JSON paths. */
export function collectTranslationUnits(manuscript: OmiManuscript, scope: TranslationScope): TranslationUnit[] {
  if (scope.kind === 'manuscript' && scope.id !== manuscript.id) throw new Error('Unknown translation scope.');
  const objects = new Map<string, OmiBlock | OmiSection>();
  function visitBlocks(blocks: OmiBlock[]): void {
    for (const block of blocks) { objects.set(block.id, block); visitBlocks(block.children ?? []); }
  }
  function visitSections(sections: OmiSection[]): void {
    for (const section of sections) { objects.set(section.id, section); visitBlocks(section.blocks); visitSections(section.children ?? []); }
  }
  visitSections(manuscript.sections);
  if (scope.kind !== 'manuscript' && !objects.has(scope.id)) throw new Error('Unknown translation scope.');
  const annotations = new Map(manuscript.annotations.map((item) => [item.id, item]));
  const fingerprints = new Map<string, string>();
  return buildStructuredTranslationPlan(manuscript, scope).segments.map((segment) => {
    const kind = segment.id.slice(0, segment.id.indexOf(':'));
    const objectId = kind === 'front' ? manuscript.id : kind === 'legacy'
      ? segment.id.slice('legacy:'.length)
      : segment.id.slice(kind.length + 1, segment.id.lastIndexOf(':'));
    const object = kind === 'annotation' ? annotations.get(objectId) : objects.get(objectId);
    // Section and front fields have independent anchors. Text/visual blocks use
    // their complete content so repeated text cannot silently rebind after edits.
    const context = kind === 'section' ? (object as OmiSection | undefined)?.title
      : kind === 'front' ? (segment.id.startsWith('front:keyword:') ? manuscript.keywords : segment.text)
      : kind === 'visual' && object && 'visual' in object && object.visual?.kind === 'image' && object.visual.assetId
        ? { ...object, visual: { ...object.visual, src: '' } } : object;
    const contextKey = kind === 'front' ? segment.id.startsWith('front:keyword:') ? 'front:keywords' : segment.id : `${kind}:${objectId}`;
    let digest = fingerprints.get(contextKey);
    if (!digest) { digest = fingerprint(context); fingerprints.set(contextKey, digest); }
    return { anchor: segment.id, objectId, text: segment.text, fingerprint: digest };
  });
}

export function getTranslationModel(manuscript: OmiManuscript): TranslationModel {
  const value = manuscript.extensions?.[TRANSLATION_EXTENSION];
  if (value === undefined) return { profile: TRANSLATION_PROFILE, variants: [] };
  validateTranslationModel(value, manuscript.id);
  return value as TranslationModel;
}

export function withTranslationModel(manuscript: OmiManuscript, model: TranslationModel): OmiManuscript {
  validateTranslationModel(model, manuscript.id);
  const current = {
    ...model,
    profile: TRANSLATION_PROFILE,
    variants: model.variants.map(variant => ({
      ...variant,
      alignments: variant.alignments.map(item => {
        // A single-text approval is historical under the ordered-target profile.
        // Keep it in the ledger without inferring approval of a target group.
        if (item.status !== 'reviewed' || item.reviews?.at(-1)?.binding) return item;
        const draft = { ...item };
        invalidateTranslationReview(draft);
        return draft;
      }),
    })),
  };
  return { ...manuscript, extensions: { ...manuscript.extensions, [TRANSLATION_EXTENSION]: current } };
}

export function createManuscriptTranslation(
  source: OmiManuscript,
  scope: TranslationScope,
  targetLanguage: string,
  translated: TranslationSegment[] = [],
  origin: TranslationOrigin = { method: 'human', createdAt: new Date().toISOString() },
): ManuscriptTranslation {
  const sourceLanguage = requireLanguage(source.locale);
  const target = requireLanguage(targetLanguage);
  if (sourceLanguage === target) throw new Error('Source and target languages must differ.');
  const units = collectTranslationUnits(source, scope);
  if (!units.length) throw new Error('The translation scope contains no supported text.');
  const allowed = new Set(units.map((unit) => unit.anchor));
  const supplied = new Map<string, string>();
  for (const item of translated) {
    if (!allowed.has(item.id) || supplied.has(item.id) || typeof item.text !== 'string') throw new Error('Invalid or duplicate translation anchor.');
    supplied.set(item.id, item.text);
  }
  const timestamp = origin.createdAt;
  return {
    id: crypto.randomUUID(), sourceManuscriptId: source.id,
    sourceRevisionId: source.headRevisionId, sourceLanguage, targetLanguage: target,
    scope: { ...scope }, createdAt: timestamp, modifiedAt: timestamp,
    archivedAlignments: [], alignments: units.map((unit) => ({
      id: crypto.randomUUID(), sourceAnchor: unit.anchor, sourceObjectId: unit.objectId,
      sourceText: unit.text, sourceFingerprint: unit.fingerprint,
      targetText: supplied.get(unit.anchor) ?? '', status: 'draft', equivalence: 'unassessed',
      notes: '', origin: origin.method === 'machine' && !supplied.has(unit.anchor)
        ? { method: 'human', createdAt: timestamp } : { ...origin }, modifiedAt: timestamp,
    })),
  };
}

export function translationFreshness(
  manuscript: OmiManuscript,
  variant: ManuscriptTranslation,
  alignment: TranslationAlignment,
  units = currentUnits(manuscript, variant),
): TranslationFreshness {
  const current = units.get(alignment.sourceAnchor);
  if (!current) return 'missing';
  if (variant.sourceManuscriptId !== manuscript.id || variant.sourceLanguage !== normalizeManuscriptLanguageTag(manuscript.locale)
    || current.objectId !== alignment.sourceObjectId || current.text !== alignment.sourceText || current.fingerprint !== alignment.sourceFingerprint) return 'stale';
  return 'current';
}

export function currentUnits(manuscript: OmiManuscript, variant: ManuscriptTranslation): Map<string, TranslationUnit> {
  // A deleted scope remains readable in the translation ledger.
  try { return new Map(collectTranslationUnits(manuscript, variant.scope).map((unit) => [unit.anchor, unit])); }
  catch { return new Map(); }
}

/** Legacy single-text rows have a stable first paragraph without rewriting old snapshots. */
export function translationTargetUnits(alignment: TranslationAlignment): TranslationTargetUnit[] {
  return alignment.targetUnits ?? [{ id: alignment.id, text: alignment.targetText }];
}

function targetSequenceDigest(units: TranslationTargetUnit[]): string {
  return fingerprint(units.map(({ id, text }) => [id, text]));
}

function reviewContextDigest(variant: ManuscriptTranslation, item: TranslationAlignment): string {
  return fingerprint([variant.sourceManuscriptId, variant.sourceLanguage, variant.id, variant.targetLanguage,
    item.id, item.sourceAnchor, item.sourceObjectId, item.sourceFingerprint, item.sourceText, item.equivalence]);
}

export function translationReviewMatches(variant: ManuscriptTranslation, item: TranslationAlignment, profile?: TranslationModel['profile']): boolean {
  if (item.status !== 'reviewed') return false;
  const last = item.reviews?.at(-1);
  if (!last?.binding) return profile === LEGACY_TRANSLATION_PROFILE && !item.targetUnits && !item.reviews;
  return last.binding.contextDigest === reviewContextDigest(variant, item)
    && last.binding.targetSequenceDigest === targetSequenceDigest(translationTargetUnits(item));
}

export function translationReviewHistory(item: TranslationAlignment): TranslationReview[] {
  if (item.reviews) return item.reviews;
  return item.reviewedAt ? [{reviewedAt: item.reviewedAt, reviewedByAgentId: item.reviewedByAgentId}] : [];
}

function invalidateTranslationReview(item: TranslationAlignment) {
  const history = translationReviewHistory(item);
  if (history.length) item.reviews = history;
  item.status = 'draft';
  delete item.reviewedAt;
  delete item.reviewedByAgentId;
}

export function translationProgress(manuscript: OmiManuscript, variant: ManuscriptTranslation) {
  const units = currentUnits(manuscript, variant);
  const stale = variant.alignments.filter((item) => translationFreshness(manuscript, variant, item, units) !== 'current').length;
  const aligned = new Set(variant.alignments.map((item) => item.sourceAnchor));
  const added = [...units.keys()].filter((anchor) => !aligned.has(anchor)).length;
  const profile = (manuscript.extensions?.[TRANSLATION_EXTENSION] as TranslationModel | undefined)?.profile;
  const reviewed = variant.alignments.filter((item) => translationReviewMatches(variant, item, profile) && translationTargetUnits(item).every(unit => unit.text.trim())
    && translationFreshness(manuscript, variant, item, units) === 'current').length;
  return { total: variant.alignments.length + added, reviewed, stale, added,
    ready: variant.alignments.length > 0 && stale === 0 && added === 0 && reviewed === variant.alignments.length };
}

export function editTranslationAlignment(
  manuscript: OmiManuscript,
  variant: ManuscriptTranslation,
  alignmentId: string,
  input: TranslationEdit,
  actorAgentId?: string,
): ManuscriptTranslation {
  const alignment = variant.alignments.find((item) => item.id === alignmentId);
  if (!alignment) throw new Error('Unknown translation alignment.');
  const now = new Date().toISOString();
  const edited = { ...alignment, ...input, modifiedAt: now };
  const previousUnits = translationTargetUnits(alignment);
  if (input.targetUnits !== undefined && input.targetText !== undefined) throw new Error('Supply one target representation.');
  if (input.targetUnits !== undefined) {
    if (!input.targetUnits.length || input.targetUnits.length > 256) throw new Error('Invalid target paragraph count.');
    const occupied = new Set(variant.alignments.filter(item => item.id !== alignmentId)
      .flatMap(item => translationTargetUnits(item).map(unit => unit.id)));
    for (const unit of input.targetUnits) {
      if (!unit.id.trim() || occupied.has(unit.id) || typeof unit.text !== 'string') throw new Error('Invalid target paragraph.');
      occupied.add(unit.id);
    }
    edited.targetUnits = input.targetUnits.map(unit => ({...unit}));
    edited.targetText = edited.targetUnits.map(unit => unit.text).join('\n\n');
  } else if (input.targetText !== undefined && alignment.targetUnits && input.targetText !== alignment.targetText) {
    if (previousUnits.length !== 1) throw new Error('Edit split translations by paragraph ID.');
    edited.targetUnits = [{ id: previousUnits[0].id, text: input.targetText }];
  }
  const units = translationTargetUnits(edited);
  const targetChanged = units.length !== previousUnits.length
    || units.some((unit, i) => unit.id !== previousUnits[i].id || unit.text !== previousUnits[i].text);
  if (!targetChanged && !alignment.targetUnits) delete edited.targetUnits;
  const fresh = translationFreshness(manuscript, variant, alignment) === 'current';
  if (targetChanged || edited.equivalence !== alignment.equivalence || (input.status !== 'reviewed' && !fresh)) edited.status = 'draft';
  if (edited.status === 'reviewed' && (units.some(unit => !unit.text.trim()) || edited.equivalence === 'unassessed' || !fresh))
    throw new Error('Only current, nonempty, assessed translations can be reviewed.');
  if (actorAgentId && !manuscript.agents.some((agent) => agent.id === actorAgentId)) throw new Error('Unknown translator agent.');
  if (actorAgentId) edited.lastEditorAgentId = actorAgentId;
  else delete edited.lastEditorAgentId;
  if (edited.status === 'draft') invalidateTranslationReview(edited);
  else if (input.status === 'reviewed') {
    edited.targetUnits = units;
    edited.reviews = [...translationReviewHistory(alignment), {
      reviewedAt: now, ...(actorAgentId && { reviewedByAgentId: actorAgentId }),
      binding: { sourceRevisionId: manuscript.headRevisionId, contextDigest: reviewContextDigest(variant, edited),
        targetSequenceDigest: targetSequenceDigest(units) },
    }];
    edited.reviewedAt = now;
    if (actorAgentId) edited.reviewedByAgentId = actorAgentId;
    else delete edited.reviewedByAgentId;
  }
  return { ...variant, modifiedAt: now, alignments: variant.alignments.map((item) => item.id === alignmentId ? edited : item) };
}

/** Explicit rebase keeps target text and missing objects; all changed mappings need review. */
export function synchronizeTranslation(manuscript: OmiManuscript, variant: ManuscriptTranslation): ManuscriptTranslation {
  if (variant.sourceManuscriptId !== manuscript.id ||
    (variant.scope.kind === 'manuscript' && variant.scope.id !== manuscript.id)) {
    throw new Error('Translation synchronization must target the original source manuscript.');
  }
  if (variant.sourceLanguage !== requireLanguage(manuscript.locale)) throw new Error('The source language changed; create a new language relationship.');
  const units = currentUnits(manuscript, variant);
  const now = new Date().toISOString();
  const alignments = variant.alignments.map((item) => {
    const unit = units.get(item.sourceAnchor);
    units.delete(item.sourceAnchor);
    // Fingerprints alone cannot re-establish review provenance: require the
    // same scholarly object and source text as well as the same digest.
    if (!unit || (unit.fingerprint === item.sourceFingerprint &&
      unit.objectId === item.sourceObjectId && unit.text === item.sourceText)) return item;
    const rebased = { ...item, sourceText: unit.text, sourceFingerprint: unit.fingerprint, sourceObjectId: unit.objectId,
      status: 'draft' as const, equivalence: 'unassessed' as const, modifiedAt: now };
    invalidateTranslationReview(rebased);
    return rebased;
  });
  for (const unit of units.values()) alignments.push({
    id: crypto.randomUUID(), sourceAnchor: unit.anchor, sourceObjectId: unit.objectId,
    sourceText: unit.text, sourceFingerprint: unit.fingerprint, targetText: '',
    status: 'draft', equivalence: 'unassessed', notes: '', origin: { method: 'human', createdAt: now }, modifiedAt: now,
  });
  return { ...variant, sourceRevisionId: manuscript.headRevisionId, modifiedAt: now, alignments };
}

/** Explicitly omit a deleted source object from release without losing its translation. */
export function archiveMissingTranslation(manuscript: OmiManuscript, variant: ManuscriptTranslation, alignmentId: string): ManuscriptTranslation {
  const item = variant.alignments.find((item) => item.id === alignmentId);
  if (!item || translationFreshness(manuscript, variant, item) !== 'missing') throw new Error('Only missing source alignments can be archived.');
  return { ...variant, modifiedAt: new Date().toISOString(), alignments: variant.alignments.filter((item) => item.id !== alignmentId),
    archivedAlignments: [...variant.archivedAlignments, item] };
}

/** Strictly validate the profile we own; unknown future profiles stay opaque. */
export function validateTranslationModel(value: unknown, manuscriptId: string): void {
  if (!record(value) || !isKnownTranslationProfile(value.profile) || !Array.isArray(value.variants)) throw new Error('Unsupported or invalid Studio translation profile.');
  const ids = new Set<string>();
  function unique(value: unknown): void {
    if (typeof value !== 'string' || !value.trim() || ids.has(value)) throw new Error('Duplicate or empty translation identifier.');
    ids.add(value);
  }
  for (const variant of value.variants) {
    if (!record(variant)) throw new Error('Invalid translation variant.');
    unique(variant.id);
    if (variant.sourceManuscriptId !== manuscriptId || typeof variant.sourceRevisionId !== 'string' || !variant.sourceRevisionId
      || !record(variant.scope) || !['manuscript', 'section', 'block'].includes(String(variant.scope.kind))
      || typeof variant.scope.id !== 'string' || !variant.scope.id || !Array.isArray(variant.alignments) || !Array.isArray(variant.archivedAlignments)
      || !validTime(variant.createdAt) || !validTime(variant.modifiedAt)) throw new Error('Invalid translation source or scope.');
    if (typeof variant.sourceLanguage !== 'string' || typeof variant.targetLanguage !== 'string'
      || requireLanguage(variant.sourceLanguage) !== variant.sourceLanguage || requireLanguage(variant.targetLanguage) !== variant.targetLanguage
      || variant.sourceLanguage === variant.targetLanguage) throw new Error('Translation languages must be distinct canonical BCP 47 tags.');
    const anchors = new Set<string>();
    const activeTargetIds = new Set<string>();
    for (const [index, item] of [...variant.alignments, ...variant.archivedAlignments].entries()) {
      const active = index < variant.alignments.length;
      if (!record(item)) throw new Error('Invalid translation alignment.');
      unique(item.id);
      if (typeof item.sourceAnchor !== 'string' || !item.sourceAnchor || (active && anchors.has(item.sourceAnchor))
        || typeof item.sourceObjectId !== 'string' || !item.sourceObjectId
        || typeof item.sourceText !== 'string' || typeof item.targetText !== 'string' || typeof item.notes !== 'string'
        || typeof item.sourceFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.sourceFingerprint)
        || !['draft', 'reviewed'].includes(String(item.status)) || !['unassessed', 'equivalent', 'adapted'].includes(String(item.equivalence))
        || !record(item.origin) || !['human', 'machine'].includes(String(item.origin.method))
        || !validTime(item.origin.createdAt) || !validTime(item.modifiedAt)
        || (item.origin.provider !== undefined && typeof item.origin.provider !== 'string')
        || (item.origin.method === 'machine' && (typeof item.origin.provider !== 'string' || !item.origin.provider.trim()))
        || (item.origin.actorAgentId !== undefined && typeof item.origin.actorAgentId !== 'string')
        || (item.lastEditorAgentId !== undefined && typeof item.lastEditorAgentId !== 'string')
        || (item.reviewedByAgentId !== undefined && typeof item.reviewedByAgentId !== 'string')
        || (item.reviewedAt !== undefined && !validTime(item.reviewedAt))
        || (item.status === 'reviewed' && (!item.targetText.trim() || item.equivalence === 'unassessed'))) throw new Error('Invalid translation alignment fields.');
      const targetIds = active ? activeTargetIds : new Set<string>();
      if (item.targetUnits === undefined) {
        if (targetIds.has(item.id as string)) throw new Error('Duplicate target paragraph ID.');
        targetIds.add(item.id as string);
      } else {
        if (!Array.isArray(item.targetUnits) || !item.targetUnits.length || item.targetUnits.length > 256)
          throw new Error('Invalid target paragraph count.');
        for (const unit of item.targetUnits) {
          if (!record(unit) || typeof unit.id !== 'string' || !unit.id.trim() || targetIds.has(unit.id) || typeof unit.text !== 'string')
            throw new Error('Invalid target paragraph.');
          targetIds.add(unit.id);
        }
        if (item.targetUnits.map(unit => unit.text).join('\n\n') !== item.targetText) throw new Error('Inconsistent target text projection.');
      }
      if (item.reviews !== undefined && (!Array.isArray(item.reviews) || !item.reviews.every(validReview))) {
        throw new Error('Invalid translation review evidence.');
      }
      if (active) anchors.add(item.sourceAnchor);
    }
  }
}

function validReview(value: unknown): boolean {
  if (!record(value) || !validTime(value.reviewedAt) ||
    (value.reviewedByAgentId !== undefined && typeof value.reviewedByAgentId !== 'string')) return false;
  const binding = value.binding;
  if (binding === undefined) return true;
  const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  return record(binding) && typeof binding.sourceRevisionId === 'string' && !!binding.sourceRevisionId
    && digest(binding.contextDigest) && digest(binding.targetSequenceDigest);
}

function requireLanguage(value: string): string {
  const tag = normalizeManuscriptLanguageTag(value);
  if (!tag || ['mul', 'und', 'zxx'].includes(tag)) throw new Error('A concrete BCP 47 language is required.');
  return tag;
}
function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function validTime(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const year = Number(value.slice(0, 4)); const month = Number(value.slice(5, 7)); const day = Number(value.slice(8, 10));
  if (Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59 || Number(value.slice(17, 19)) > 59) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}
function fingerprint(value: unknown): string {
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
    : record(value) ? Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, stable(value[key])])) : value;
  return sha256HexSync(new TextEncoder().encode(JSON.stringify(stable(value)) ?? 'null'));
}
