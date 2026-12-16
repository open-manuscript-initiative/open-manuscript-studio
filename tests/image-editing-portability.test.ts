import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { createAssetMetadata } from '../src/model/assets.ts';
import { DEFAULT_IMAGE_EDITS, DEFAULT_RASTER_TONE } from '../src/model/imageEditing.ts';
import { findManuscriptBlock } from '../src/model/manuscriptTreeTraversal.ts';
import { publicPublicationManuscript } from '../src/model/publicationAnnotations.ts';
import { commitManuscriptRevision, extractManuscriptState } from '../src/model/versioning.ts';
import { clearMemoryAssetCache, getAssetPayload, putAssetPayload } from '../src/services/assetRepository.ts';
import { buildRegisteredExport } from '../src/services/exchangeAdapters.ts';
import { hydrateImageAssets } from '../src/services/imageAssetPortability.ts';
import { readLocalManuscriptBytes } from '../src/services/localManuscriptImport.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { parseOmiJson, toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import type { OmiImageBlockData, OmiManuscript } from '../src/types/omi.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { createReferenceManuscript, REFERENCE_IMAGE_PNG_BASE64 } from './referenceManuscriptFixture.ts';

const figureId = 'edited-figure';
const inline = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
const figure = (manuscript: OmiManuscript) => findManuscriptBlock(manuscript.sections, figureId)!.block.visual as OmiImageBlockData;

async function fixture() {
  const png = new PNG({ width: 2, height: 1 });
  png.data.set([255, 0, 0, 255, 0, 0, 255, 255]);
  const originalBytes = new Uint8Array(PNG.sync.write(png));
  const cropped = new PNG({ width: 1, height: 1 });
  cropped.data.set([0, 0, 255, 255]);
  const editedBytes = new Uint8Array(PNG.sync.write(cropped));
  const original = await createAssetMetadata(originalBytes, { id: 'original-asset', mediaType: 'image/png', fileName: 'original.png' });
  const edited = await createAssetMetadata(editedBytes, { id: 'edited-asset', mediaType: 'image/png', fileName: 'edited.png' });
  const manuscript = createVersionedTestManuscript();
  manuscript.assets = [original, edited];
  manuscript.sections[0]!.blocks[0]!.children = [{ id: figureId, type: 'image', content: '', visual: {
    kind: 'image', assetId: edited.id, src: inline(editedBytes), mediaType: 'image/png', alt: 'A cropped image',
    imageEditing: { version: 1, source: { assetId: original.id, mediaType: 'image/png', width: 2, height: 1,
      dataUrl: inline(originalBytes) }, recipe: { ...DEFAULT_IMAGE_EDITS, crop: { x: .5, y: 0, width: .5, height: 1 } }, renderedAssetId: edited.id },
  } }];
  const committed = commitManuscriptRevision(manuscript, extractManuscriptState(manuscript), {
    summary: 'Synthetic image edit', events: [{ operation: 'block.update', targetId: 'block-one',
      nextValue: manuscript.sections[0]!.blocks[0] }], timestamp: '2026-12-14T09:00:00.000Z',
  });
  return { manuscript: committed, original, edited, originalBytes, editedBytes };
}

test('portable image-editing profiles require valid recipes and resolvable original/derivative metadata, including history', async () => {
  const { manuscript } = await fixture();
  const portable = toPortableOmiManuscript(manuscript);
  assert.deepEqual(figure(parseOmiJson(JSON.stringify(portable))).imageEditing, figure(manuscript).imageEditing);
  for (const mutate of [
    (copy: OmiManuscript) => { Object.assign(figure(copy).imageEditing!, { version: 2 }); },
    (copy: OmiManuscript) => { Object.assign(figure(copy).imageEditing!.recipe, { futureTransform: 1 }); },
    (copy: OmiManuscript) => { figure(copy).imageEditing!.recipe.crop.width = 2; },
    (copy: OmiManuscript) => { figure(copy).imageEditing!.renderedAssetId = 'unregistered'; },
    (copy: OmiManuscript) => { copy.assets = copy.assets!.filter(asset => asset.id !== 'original-asset'); },
    (copy: OmiManuscript) => { figure(copy).imageEditing!.source.dataUrl = 'https://example.invalid/original.png'; },
    (copy: OmiManuscript) => {
      const state = copy.revisionHistory.revisions.at(-1)!.snapshot.state;
      const visual = findManuscriptBlock(state.sections, figureId)!.block.visual as OmiImageBlockData;
      visual.imageEditing!.recipe.rotation = 999;
    },
  ]) {
    const copy = structuredClone(portable) as OmiManuscript;
    mutate(copy);
    assert.throws(() => parseOmiJson(JSON.stringify(copy)), /image|Image/);
  }
});

test('public projection removes original editing data at nested depths without touching working files or history', async () => {
  const { manuscript } = await fixture();
  const before = JSON.stringify(manuscript);
  for (const preserveHiddenText of [false, true]) {
    const projected = publicPublicationManuscript(manuscript, { preserveHiddenText });
    assert.equal(figure(projected).imageEditing, undefined);
    assert.equal(figure(projected).src, figure(manuscript).src);
    assert.equal(figure(projected).assetId, 'edited-asset');
  }
  assert.equal(JSON.stringify(manuscript), before);
});

test('Office image hydration reads only current derivative while authoring hydration also preserves original', async () => {
  const { manuscript, originalBytes, editedBytes } = await fixture();
  const input = structuredClone(manuscript), reads: string[] = [];
  figure(input).src = '';
  delete figure(input).imageEditing!.source.dataUrl;
  const readAsset = async (_id: string, assetId: string) => {
    reads.push(assetId);
    return assetId === 'edited-asset' ? editedBytes : originalBytes;
  };
  const publication = await hydrateImageAssets(input, { readAsset });
  assert.deepEqual(reads, ['edited-asset']);
  assert.equal(figure(publication).src, inline(editedBytes));
  assert.equal(figure(input).src, '');
  reads.length = 0;
  const authoring = await hydrateImageAssets(input, { preserveOriginal: true, readAsset });
  assert.deepEqual(reads, ['edited-asset', 'original-asset']);
  assert.equal(figure(authoring).imageEditing!.source.dataUrl, inline(originalBytes));
  assert.equal(figure(input).imageEditing!.source.dataUrl, undefined);
});

test('hydration rejects corrupt repository bytes even with a valid inline fallback and rejects oversized declarations before reading', async () => {
  const { manuscript } = await fixture();
  await assert.rejects(hydrateImageAssets(manuscript, { readAsset: async () => new Uint8Array([0]) }), /checksum|size|SHA-256/);
  const oversized = structuredClone(manuscript);
  oversized.assets!.find(asset => asset.id === 'edited-asset')!.size = 101 * 1024 * 1024;
  let reads = 0;
  await assert.rejects(hydrateImageAssets(oversized, { readAsset: async () => { reads++; return undefined; } }), /100 MiB/);
  assert.equal(reads, 0);
});

test('JSON working-file export preserves legacy image references without bytes while publication exports remain strict', async () => {
  clearMemoryAssetCache();
  const manuscript = createReferenceManuscript();
  const before = serializeOmiJson(manuscript);
  const saved = await buildRegisteredExport('omi-json', manuscript);
  assert.equal(await saved.blob.text(), before);
  assert.equal(serializeOmiJson(manuscript), before);
  for (const format of ['docx', 'odt', 'epub'] as const) {
    await assert.rejects(buildRegisteredExport(format, manuscript), /Image bytes are unavailable for asset asset-image/);
  }
});

test('authoring save hydrates available ordinary images and never mutates their metadata or signed history', async () => {
  const manuscript = createReferenceManuscript();
  const before = JSON.stringify(manuscript);
  const bytes = new Uint8Array(Buffer.from(REFERENCE_IMAGE_PNG_BASE64, 'base64'));
  const hydrated = await hydrateImageAssets(manuscript, {
    preserveOriginal: true, allowMissingUneditedAssets: true, readAsset: async () => bytes,
  });
  const visual = findManuscriptBlock(hydrated.sections, 'block-image')!.block.visual as OmiImageBlockData;
  assert.equal(visual.src, inline(bytes));
  assert.deepEqual(hydrated.assets, manuscript.assets);
  assert.deepEqual(hydrated.revisionHistory, manuscript.revisionHistory);
  assert.equal(JSON.stringify(manuscript), before);
});

test('authoring compatibility rejects corrupt supplied bytes and malformed inline payloads rather than retaining them as missing', async () => {
  const manuscript = createReferenceManuscript();
  const options = { preserveOriginal: true, allowMissingUneditedAssets: true };
  await assert.rejects(hydrateImageAssets(manuscript, {
    ...options, readAsset: async () => new Uint8Array([0]),
  }), /declared size/);
  const visual = findManuscriptBlock(manuscript.sections, 'block-image')!.block.visual as OmiImageBlockData;
  for (const src of ['data:image/png;base64,not-base64!', 'data:image/png;base64,AA==']) {
    visual.src = src;
    await assert.rejects(hydrateImageAssets(manuscript, {
      ...options, readAsset: async () => undefined,
    }), /unavailable|declared size/);
  }
});

test('authoring compatibility still requires originals and derivatives of edited images, including retained editing history', async () => {
  const { manuscript, originalBytes, editedBytes } = await fixture();
  const input = structuredClone(manuscript);
  for (const sections of [input.sections, ...input.revisionHistory.revisions.map(revision => revision.snapshot.state.sections)]) {
    const visual = findManuscriptBlock(sections, figureId)?.block.visual;
    if (visual?.kind !== 'image') continue;
    visual.src = '';
    if (visual.imageEditing) delete visual.imageEditing.source.dataUrl;
  }
  for (const missing of ['original-asset', 'edited-asset']) {
    await assert.rejects(hydrateImageAssets(input, {
      preserveOriginal: true, allowMissingUneditedAssets: true,
      readAsset: async (_id, assetId) => assetId === missing ? undefined
        : assetId === 'original-asset' ? originalBytes : editedBytes,
    }), new RegExp(`Image bytes are unavailable for asset ${missing}`));
  }
  // A restored original is ordinary in the current state, but its earlier
  // editing profile still makes the original bytes preservation-critical.
  figure(input).assetId = 'original-asset';
  delete figure(input).imageEditing;
  await assert.rejects(hydrateImageAssets(input, {
    preserveOriginal: true, allowMissingUneditedAssets: true, readAsset: async () => undefined,
  }), /Image bytes are unavailable for asset original-asset/);
});

test('OMI packages recover both inline assets with an empty repository and strip only redundant current-state payloads', async () => {
  const { manuscript, originalBytes, editedBytes } = await fixture();
  clearMemoryAssetCache();
  const history = JSON.stringify(manuscript.revisionHistory);
  const archive = await buildOmiContainer(manuscript, async () => undefined);
  assert.equal(archive.validForExport, true, JSON.stringify(archive.diagnostics));
  const reopened = await inspectOmiContainer(archive.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.equal(figure(reopened.manuscript!).src, '');
  assert.equal(figure(reopened.manuscript!).imageEditing!.source.dataUrl, undefined);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'original-asset')!.bytes, originalBytes);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'edited-asset')!.bytes, editedBytes);
  assert.equal(JSON.stringify(manuscript.revisionHistory), history);
  assert.deepEqual(reopened.manuscript!.revisionHistory, JSON.parse(history));
});

test('opening a portable JSON working file restores checksum-verified derivative and original for publication on a new device', async () => {
  const { manuscript, originalBytes, editedBytes } = await fixture();
  const bytes = new TextEncoder().encode(serializeOmiJson(manuscript));
  clearMemoryAssetCache();
  const opened = await readLocalManuscriptBytes(bytes);
  assert.equal(opened.isContainer, false);
  assert.deepEqual(await getAssetPayload(manuscript.id, 'original-asset'), originalBytes);
  assert.deepEqual(await getAssetPayload(manuscript.id, 'edited-asset'), editedBytes);
  await putAssetPayload(manuscript.id, 'edited-asset', new Uint8Array([0]));
  await assert.rejects(hydrateImageAssets(opened.manuscript), /checksum|size|SHA-256/);
});

test('a later invalid embedded original cannot overwrite an existing cached image during rejected JSON import', async () => {
  const { manuscript, original, edited, originalBytes } = await fixture();
  const existing = new Uint8Array([9, 8, 7]);
  clearMemoryAssetCache();
  await putAssetPayload(manuscript.id, edited.id, existing);
  manuscript.assets = [edited, original];
  const corrupt = originalBytes.slice();
  corrupt[corrupt.length - 1] ^= 1;
  figure(manuscript).imageEditing!.source.dataUrl = inline(corrupt);
  const bytes = new TextEncoder().encode(serializeOmiJson(manuscript));
  await assert.rejects(readLocalManuscriptBytes(bytes), /checksum/);
  assert.deepEqual(await getAssetPayload(manuscript.id, edited.id), existing);
});

test('v2 is opt-in per image and revision, with strict geometry and private scan data', async () => {
  const { manuscript } = await fixture();
  const file = toPortableOmiManuscript(manuscript) as OmiManuscript;
  const image = figure(file);
  const corners = [{ x: .5, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: .5, y: 1 }];
  Object.assign(image.imageEditing!, { version: 2, perspective: corners, recipe: DEFAULT_IMAGE_EDITS });
  const parsed = parseOmiJson(JSON.stringify(file));
  assert.deepEqual(figure(parsed).imageEditing, image.imageEditing);
  assert.equal(figure(publicPublicationManuscript(parsed)).imageEditing, undefined);
  const previous = (copy: OmiManuscript) => {
    const snapshot = copy.revisionHistory.revisions.at(-1)!.snapshot.state;
    return (findManuscriptBlock(snapshot.sections, figureId)!.block.visual as OmiImageBlockData).imageEditing!;
  };
  assert.equal(previous(parsed).version, 1);
  for (const update of [
    { version: 1 }, { version: 3 }, { perspective: corners.slice(0, 3) }, { perspective: corners.toReversed() },
    { perspective: [{ ...corners[0], unexpected: true }, ...corners.slice(1)] }, { url: 'file.bin' },
    { recipe: { unknown: true } }, { renderedAssetId: image.imageEditing!.source.assetId },
  ]) {
    for (const history of [false, true]) {
      const bad = structuredClone(file);
      Object.assign(history ? previous(bad) : figure(bad).imageEditing!, image.imageEditing, update);
      assert.throws(() => parseOmiJson(JSON.stringify(bad)), /invalid image-editing profile/);
    }
  }
});

test('v3 tone stays portable in JSON and archives; invalid cross-field values reject in current state and history', async () => {
  const { manuscript, originalBytes, editedBytes } = await fixture();
  const state = figure(manuscript).imageEditing!;
  const tone = { ...DEFAULT_RASTER_TONE, gamma: 1.5 };
  Object.assign(state, { version: 3, recipe: { ...state.recipe, tone } });
  const committed = commitManuscriptRevision(manuscript, extractManuscriptState(manuscript), {
    summary: 'Apply advanced tonal adjustment', events: [{ operation: 'block.update', targetId: 'block-one',
      nextValue: manuscript.sections[0]!.blocks[0] }], timestamp: '2026-12-15T09:00:00.000Z',
  });
  const portable = toPortableOmiManuscript(committed) as OmiManuscript;
  const parsed = parseOmiJson(JSON.stringify(portable));
  assert.deepEqual(figure(parsed).imageEditing!.recipe.tone, tone);
  assert.equal(figure(publicPublicationManuscript(parsed)).imageEditing, undefined);
  const archive = await buildOmiContainer(parsed, async () => undefined);
  assert.equal(archive.validForExport, true, JSON.stringify(archive.diagnostics));
  const reopened = await inspectOmiContainer(archive.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(figure(reopened.manuscript!).imageEditing!.recipe.tone, tone);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'original-asset')!.bytes, originalBytes);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'edited-asset')!.bytes, editedBytes);
  for (const invalid of [{ blackPoint: 200, whitePoint: 100 }, { curve: [128, 64, 192] }, { gamma: 9 }]) {
    for (const history of [false, true]) {
      const bad = structuredClone(portable);
      const target = history
        ? (findManuscriptBlock(bad.revisionHistory.revisions.at(-1)!.snapshot.state.sections, figureId)!.block.visual as OmiImageBlockData)
        : figure(bad);
      Object.assign(target.imageEditing!, { version: 3, recipe: { ...state.recipe, tone: { ...tone, ...invalid } } });
      assert.throws(() => parseOmiJson(JSON.stringify(bad)), /invalid image-editing profile/);
    }
  }
});
