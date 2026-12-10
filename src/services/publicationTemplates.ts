import { readOmpVolumeOrigin } from '../model/ompVolumeOrigin';
import { importedOjsIssueFields, OJS_ISSUE_TEMPLATE_ID, safeOjsIssueTemplate } from '../model/ojsIssuePublication';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { createPublicationMatter, getPublicationMatter, publicationMatterTemplate, validatePublicationMatter, type PublicationMatter, PUBLICATION_MATTER_EXTENSION } from '../model/publicationMatter';
import { BUILTIN_PUBLICATION_PROFILES, resolvePublicationProfile } from '../model/publicationProfile';
import { validatePublisherProfile } from '../model/publisherProfileImport';
import { applyPublicationTemplate, capturePublicationMatter, publicationTemplateDefaultFields, publicationTemplatePageToken, recurringPublicationMetadata, templateMatterAssetIds, type PublicationTemplate } from '../model/publicationTemplates';
import { createAssetMetadata, sha256Hex } from '../model/assets';
import { clonePublicationStyleTemplate, normalizePublicationStyle, type PublicationStyle } from './publicationStyleExport';
import { getAssetPayload, putAssetPayload } from './assetRepository';
import type { OmiManuscriptState } from '../types/omi';

export const OMP_VOLUME_TEMPLATE_ID = 'omi-omp-volume';
export const PUBLICATION_TEMPLATES_EVENT = 'omi:publication-templates-changed';
const MAX_TEMPLATE_BYTES = 24 * 1024 * 1024;
const DATABASE = 'omi-publication-templates-v1';

export function templateAssetBase64(bytes: Uint8Array): string {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(text);
}
export function templateAssetBytes(value: string): Uint8Array { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)); }

export function linkedTemplatePage(kind: PublicationMatter['pages'][number]['kind'], journal: boolean): string {
  const title = kind === 'imprint-page' ? '[omi:imprint]' : kind === 'series-page' ? '[omi:series]'
    : kind === 'front-cover' || kind === 'title-page' ? (journal ? '[omi:journal]' : '[omi:title]')
    : kind === 'half-title' || kind === 'spine' ? '[omi:title]' : '';
  const subtitle = journal && (kind === 'front-cover' || kind === 'title-page') ? '[omi:issue-identification]' : undefined;
  return publicationMatterTemplate('title-page', { title, subtitle } as OmiManuscriptState);
}

export function builtinPublicationTemplates(): PublicationTemplate[] {
  return (['omi-series-a5', 'omi-journal-150-240', OJS_ISSUE_TEMPLATE_ID, OMP_VOLUME_TEMPLATE_ID] as const).map((id) => {
    const style = clonePublicationStyleTemplate();
    const omp = id === OMP_VOLUME_TEMPLATE_ID;
    const volume = id === 'omi-series-a5' || omp;
    const kind = volume ? 'volume' : 'journal-issue';
    const ojs = id === OJS_ISSUE_TEMPLATE_ID;
    style.id = id; style.name = volume ? 'Book series — A5' : 'Journal — 150 × 240 mm';
    if (ojs) {
      style.name = 'OJS · Journal — 150 × 240 mm';
      style.runningHeaders.odd.left = '[omi:short-article-title]';
      style.runningHeaders.even.right = '[omi:journal] [omi:volume]/[omi:number] ([omi:year])';
    }
    if (omp) {
      style.name = 'OMP · Book series — A5';
      style.runningHeaders.even.right = '{{articleTitle}}';
    }
    style.description = 'Editable publication template for volumes or journal issues.';
    style.page.width = volume ? 148 : 150; style.page.height = volume ? 210 : 240;
    style.page.margins = { ...style.page.margins, top: 20, bottom: 20, inner: 20, outer: 15 };
    const profile = structuredClone(BUILTIN_PUBLICATION_PROFILES[0]!);
    profile.publicationStyle = normalizePublicationStyle(style);
    const placeholderState = { title: '{{title}}' } as OmiManuscriptState;
    const matter = createPublicationMatter(placeholderState);
    for (const page of matter.pages) {
      if (page.kind === 'imprint-page') page.content = publicationTemplatePageToken('imprint');
      if (['title-page', 'front-cover'].includes(page.kind)) page.content = publicationTemplatePageToken('titlePage');
    }
    if (ojs || omp) {
      for (const page of matter.pages) page.content = linkedTemplatePage(page.kind, ojs);
    }
    matter.publicationKind = kind;
    matter.pages.forEach((page) => { page.enabled = ['half-title', 'title-page', 'imprint-page'].includes(page.kind) || ((ojs || omp) && page.kind === 'front-cover'); });
    return { model: 'omi-publication-template', version: 1, id, name: style.name, association: '', kind, profile, defaults: {}, matter, assets: [] };
  });
}

export function isBuiltinPublicationTemplate(id: string): boolean { return ['omi-series-a5', 'omi-journal-150-240', OJS_ISSUE_TEMPLATE_ID, OMP_VOLUME_TEMPLATE_ID].includes(id); }

/** Validate every imported image, including its exact payload digest. */
export async function validatePublicationTemplate(value: unknown): Promise<PublicationTemplate> {
  const fail = (): never => { throw new Error('Invalid publication template.'); };
  if (!value || typeof value !== 'object') return fail();
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_TEMPLATE_BYTES) return fail();
  const template = value as PublicationTemplate;
  if (template.model !== 'omi-publication-template' || template.version !== 1
    || typeof template.id !== 'string' || !template.id.trim() || template.id.length > 128
    || typeof template.name !== 'string' || !template.name.trim() || template.name.length > 200
    || typeof template.association !== 'string' || template.association.length > 256
    || !['volume', 'journal-issue'].includes(template.kind)
    || !template.defaults || typeof template.defaults !== 'object' || Array.isArray(template.defaults)
    || Object.entries(template.defaults).some(([key, text]) => !publicationTemplateDefaultFields(template.kind).includes(key as keyof typeof template.defaults) || typeof text !== 'string' || text.length > 10000)
    || !Array.isArray(template.assets) || template.assets.length > 128) return fail();
  if (template.textDefaults !== undefined && (!template.textDefaults || typeof template.textDefaults !== 'object' || Array.isArray(template.textDefaults)
    || Object.entries(template.textDefaults).some(([key, text]) => !['title', 'subtitle', 'motto'].includes(key) || typeof text !== 'string' || text.length > 10000))) return fail();
  const structure = template.structureDefaults;
  if (structure !== undefined && (!structure || typeof structure !== 'object' || Array.isArray(structure)
    || Object.keys(structure).some((key) => !['noteNumberingScope', 'referencesPlacement', 'listsPlacement'].includes(key))
    || !['continuous', 'study', 'section'].includes(structure.noteNumberingScope)
    || !['study-end', 'volume-end'].includes(structure.referencesPlacement) || !['study-end', 'volume-end'].includes(structure.listsPlacement))) return fail();
  const profile = validatePublisherProfile(template.profile);
  if (!profile.publicationStyle) return fail();
  validatePublicationMatter(template.matter);
  if (template.matter.publicationKind !== template.kind) return fail();
  const ids = new Set<string>();
  let totalBytes = 0;
  for (const item of template.assets) {
    const asset = item?.metadata;
    if (!asset || typeof asset.id !== 'string' || !asset.id || asset.id.length > 128 || ids.has(asset.id)
      || typeof asset.fileName !== 'string' || asset.fileName.length > 256
      || !['image/png', 'image/jpeg', 'image/webp'].includes(asset.mediaType)
      || asset.modelVersion !== '0.1.0-alpha.1' || asset.role !== 'figure'
      || asset.checksum?.algorithm !== 'sha256' || asset.checksum.scope !== 'raw-bytes'
      || !/^[a-f0-9]{64}$/.test(asset.checksum.value)
      || typeof item.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.base64)) return fail();
    if ((totalBytes += item.base64.length) > MAX_TEMPLATE_BYTES) return fail();
    const payload = templateAssetBytes(item.base64);
    if (!payload.length || payload.length !== asset.size || await sha256Hex(payload) !== asset.checksum.value) return fail();
    ids.add(asset.id);
  }
  const referenced = new Set(templateMatterAssetIds(template));
  if ([...referenced].some((id) => !ids.has(id)) || [...ids].some((id) => !referenced.has(id))) return fail();
  return structuredClone(template);
}

export async function capturePublicationTemplate(state: OmiManuscriptState, style: PublicationStyle, name: string, association: string, id: string = crypto.randomUUID()): Promise<PublicationTemplate> {
  const source = getPublicationMatter(state) ? state : { ...state, extensions: { ...state.extensions, [PUBLICATION_MATTER_EXTENSION]: createPublicationMatter(state) } };
  const matter = capturePublicationMatter(source);
  const profile = structuredClone(resolvePublicationProfile(state));
  // A local template is an independent editable snapshot of a profile.
  delete profile.distribution;
  delete (profile as typeof profile & { protection?: unknown }).protection;
  profile.publicationStyle = normalizePublicationStyle(structuredClone(style));
  profile.rules.sections.numberingStyle = state.sectionNumberingStyle ?? profile.rules.sections.numberingStyle;
  profile.rules.citations.style = state.citationStyle ?? profile.rules.citations.style;
  profile.rules.objects.numbering = structuredClone(state.crossReferenceNumbering ?? profile.rules.objects.numbering);
  const structure = getDocumentStructureProfile(state);
  const defaults = recurringPublicationMetadata(state.titleMatter, matter.publicationKind);
  const savedAssociation = association.trim() || defaults.seriesTitle?.trim() || '';
  if (matter.publicationKind === 'volume' && !defaults.seriesTitle?.trim() && savedAssociation) defaults.seriesTitle = savedAssociation;
  const template: PublicationTemplate = { model: 'omi-publication-template', version: 1, id, name: name.trim(), association: savedAssociation, kind: matter.publicationKind,
    profile, defaults,
    textDefaults: Object.fromEntries((['title', 'subtitle', 'motto'] as const).flatMap((key) => state[key] ? [[key, state[key]]] : [])),
    structureDefaults: { noteNumberingScope: structure.noteNumberingScope, referencesPlacement: structure.referencesPlacement, listsPlacement: structure.listsPlacement },
    matter, assets: [] };
  if (importedOjsIssueFields(state) || readOmpVolumeOrigin(state)) {
    if (template.textDefaults) delete template.textDefaults.title;
    for (const key of ['doi', 'publicationYear', 'otherIdentifiers'] as const) delete template.defaults[key];
  }
  const remap = new Map<string, string>();
  for (const assetId of new Set(templateMatterAssetIds(template))) {
    const sourceAsset = state.assets?.find((asset) => asset.id === assetId);
    const payload = await getAssetPayload(state.id, assetId);
    if (!sourceAsset || !payload) throw new Error('A template image is unavailable.');
    const metadata = await createAssetMetadata(payload, { mediaType: sourceAsset.mediaType, fileName: sourceAsset.fileName, role: 'figure' });
    remap.set(assetId, metadata.id);
    template.assets.push({ metadata, base64: templateAssetBase64(payload) });
  }
  for (const page of matter.pages) {
    if (page.image) page.image.assetId = remap.get(page.image.assetId)!;
    for (const frame of page.frames ?? []) if (frame.image) frame.image.assetId = remap.get(frame.image.assetId)!;
  }
  return validatePublicationTemplate(safeOjsIssueTemplate(state, template));
}

export async function hydratePublicationTemplateAssets(manuscriptId: string, template: PublicationTemplate): Promise<void> {
  for (const item of template.assets) await putAssetPayload(manuscriptId, item.metadata.id, templateAssetBytes(item.base64));
}

export async function prepareTemplatedPublication(state: OmiManuscriptState, template: PublicationTemplate): Promise<OmiManuscriptState> {
  const validated = await validatePublicationTemplate(template);
  const next = applyPublicationTemplate(state, validated);
  await hydratePublicationTemplateAssets(state.id, validated);
  return next;
}

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('templates', { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function storedTemplates(): Promise<PublicationTemplate[]> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('templates').objectStore('templates').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
export async function loadPublicationTemplates(): Promise<PublicationTemplate[]> {
  const saved = await storedTemplates();
  return [...builtinPublicationTemplates(), ...saved.filter((template) => !isBuiltinPublicationTemplate(template.id))];
}
async function mutateTemplates(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('templates', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      change(transaction.objectStore('templates'));
    });
  } finally { db.close(); }
  window.dispatchEvent(new Event(PUBLICATION_TEMPLATES_EVENT));
}
export async function savePublicationTemplate(template: PublicationTemplate): Promise<void> {
  const validated = await validatePublicationTemplate(template);
  if (isBuiltinPublicationTemplate(template.id)) throw new Error('Built-in templates cannot be overwritten.');
  await mutateTemplates((store) => { store.put(validated); });
}
export async function deletePublicationTemplate(id: string): Promise<void> {
  if (isBuiltinPublicationTemplate(id)) throw new Error('Built-in templates cannot be deleted.');
  await mutateTemplates((store) => { store.delete(id); });
}
export async function importPublicationTemplate(file: File): Promise<PublicationTemplate> {
  if (file.size > MAX_TEMPLATE_BYTES) throw new Error('Publication template exceeds 24 MiB.');
  const template = await validatePublicationTemplate(JSON.parse(await file.text()));
  template.id = crypto.randomUUID();
  await savePublicationTemplate(template);
  return template;
}
