import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { createAssetMetadata } from '../src/model/assets.ts';
import { createDocumentStructureProfile } from '../src/model/documentProfile.ts';
import { DEFAULT_IMAGE_EDITS } from '../src/model/imageEditing.ts';
import { findManuscriptBlock } from '../src/model/manuscriptTreeTraversal.ts';
import { readSwatches, SWATCHES_KEY } from '../src/model/publicationSwatches.ts';
import { commitManuscriptRevision, extractManuscriptState } from '../src/model/versioning.ts';
import { clearMemoryAssetCache, getAssetPayload, putAssetPayload } from '../src/services/assetRepository.ts';
import { prepareWordDrawings } from '../src/services/docxDrawingImport.ts';
import { buildRegisteredExport } from '../src/services/exchangeAdapters.ts';
import { buildDocxExport } from '../src/services/exportDocx.ts';
import { buildEpubExport, buildEpubPublicationExport } from '../src/services/exportEpub.ts';
import { buildHtmlPackage } from '../src/services/exportHtmlPackage.ts';
import { buildJatsPackage } from '../src/services/exportJatsPackage.ts';
import { buildOdtExport } from '../src/services/exportOdt.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { buildStandaloneHtmlExport } from '../src/services/exportStandaloneHtml.ts';
import { hydrateImageAssets } from '../src/services/imageAssetPortability.ts';
import { readLocalManuscriptBytes } from '../src/services/localManuscriptImport.ts';
import { OdtZip } from '../src/services/odtZip.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { parseOmiJson, toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { buildPublicationHtmlArtifact } from '../src/services/publicationHtmlArtifact.ts';
import { readSvgImageDataUrl, svgImagePngFallback } from '../src/services/svgImageExport.ts';
import { defaultShape, readShape } from '../src/services/vectorShapes.ts';
import { applyVectorDocumentEdit, inspectVectorDocument, resizeVectorArtboard } from '../src/services/vectorDocumentEditing.ts';
import { inspectEditableSvg, renderEditedSvg } from '../src/services/svgImageEditing.ts';
import type { OmiImageBlockData, OmiManuscript } from '../src/types/omi.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const originalXml = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><path d="M10 10L50 10L30 50Z" fill="#d03020"/><text x="5" y="70">Original private label</text></svg>';
const editedXml = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><path d="M10 10L60 15L30 50Z" fill="#2050d0"/><text x="5" y="70">Edited public label</text></svg>';
const encoder = new TextEncoder();
const originalBytes = encoder.encode(originalXml), editedBytes = encoder.encode(editedXml);
const inline = (bytes: Uint8Array) => `data:image/svg+xml;base64,${Buffer.from(bytes).toString('base64')}`;
const figure = (manuscript: OmiManuscript) => findManuscriptBlock(manuscript.sections, 'vector-figure')!.block.visual as OmiImageBlockData;
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'));
const zip = (bytes: Uint8Array) => new OdtZip(Uint8Array.from(bytes).buffer);

async function fixture(artboard?: { width: number; height: number }, drawing = editedXml) {
  const artwork = artboard ? resizeVectorArtboard(drawing, artboard) : drawing;
  const bytes = encoder.encode(artwork);
  clearMemoryAssetCache();
  const original = await createAssetMetadata(originalBytes, { id: 'svg-original', fileName: 'original.svg', mediaType: 'image/svg+xml' });
  const edited = await createAssetMetadata(bytes, { id: 'svg-edited', fileName: 'edited.svg', mediaType: 'image/svg+xml' });
  const draft = createVersionedTestManuscript();
  draft.documentStructure = createDocumentStructureProfile('study');
  draft.assets = [original, edited];
  draft.sections[0]!.blocks.push({ id: 'vector-figure', type: 'image', content: '', visual: {
    kind: 'image', assetId: edited.id, src: inline(bytes), mediaType: 'image/svg+xml', alt: 'Editable vector illustration', width: artboard?.width ?? 120, height: artboard?.height ?? 80,
    imageEditing: { version: 1, source: { assetId: original.id, mediaType: 'image/svg+xml', width: 120, height: 80, dataUrl: inline(originalBytes) },
      recipe: { ...DEFAULT_IMAGE_EDITS }, renderedAssetId: edited.id, vector: { version: 1, svg: artwork } },
  } });
  const manuscript = commitManuscriptRevision(draft, extractManuscriptState(draft), {
    summary: 'Synthetic vector edit', events: [{ operation: 'block.update', targetId: 'vector-figure', nextValue: draft.sections[0]!.blocks.at(-1) }],
    timestamp: '2026-12-14T09:10:00.000Z',
  });
  await putAssetPayload(manuscript.id, original.id, originalBytes);
  await putAssetPayload(manuscript.id, edited.id, bytes);
  return { manuscript, original, edited };
}

async function tracedRasterFixture() {
  clearMemoryAssetCache();
  const raster = new PNG({ width: 120, height: 80 });
  for (let index = 0; index < raster.data.length; index += 4) raster.data.set([25, 100, 200, 255], index);
  const sourceBytes = new Uint8Array(PNG.sync.write(raster));
  const sourceUrl = `data:image/png;base64,${Buffer.from(sourceBytes).toString('base64')}`;
  const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><path id="trace-blue" d="M0 0H120V80H0ZM30 20V60H90V20Z" fill="#1964c8" fill-rule="evenodd"/></svg>';
  const recipe = { ...DEFAULT_IMAGE_EDITS, crop: { x: .25, y: .25, width: .5, height: .5 }, rotation: 90, outputWidth: 160 };
  const result = renderEditedSvg(encoder.encode(artwork), recipe);
  const currentBytes = new Uint8Array(await result.blob.arrayBuffer());
  const original = await createAssetMetadata(sourceBytes, { id: 'raster-original', mediaType: 'image/png', fileName: 'original.png' });
  const edited = await createAssetMetadata(currentBytes, { id: 'traced-svg', mediaType: 'image/svg+xml', fileName: 'original-edited.svg' });
  const draft = createVersionedTestManuscript();
  draft.documentStructure = createDocumentStructureProfile('study');
  draft.assets = [original, edited];
  draft.sections[0]!.blocks.push({ id: 'vector-figure', type: 'image', content: '', visual: {
    kind: 'image', assetId: edited.id, src: inline(currentBytes), mediaType: 'image/svg+xml', alt: 'Traced blue outline', width: 160, height: 240,
    imageEditing: { version: 1, source: { assetId: original.id, mediaType: 'image/png', width: 120, height: 80, dataUrl: sourceUrl,
      displayWidth: 120, displayHeight: 80 }, recipe, renderedAssetId: edited.id, vector: { version: 1, svg: artwork } },
  } });
  const manuscript = commitManuscriptRevision(draft, extractManuscriptState(draft), {
    summary: 'Synthetic raster-to-vector edit', events: [{ operation: 'block.update', targetId: 'vector-figure', nextValue: draft.sections[0]!.blocks.at(-1) }],
    timestamp: '2026-12-14T21:30:00.000Z',
  });
  await putAssetPayload(manuscript.id, original.id, sourceBytes);
  await putAssetPayload(manuscript.id, edited.id, currentBytes);
  return { manuscript, original, edited, sourceBytes, sourceUrl, currentBytes, artwork, recipe };
}

test('traced raster originals, SVG drafts and transformed vector derivatives survive JSON and OMI round trips', async () => {
  const { manuscript, original, edited, sourceBytes, currentBytes, artwork, recipe } = await tracedRasterFixture();
  const before = JSON.stringify(manuscript);
  const json = serializeOmiJson(manuscript);
  const parsed = parseOmiJson(json);
  assert.equal(figure(parsed).mediaType, 'image/svg+xml');
  assert.equal(figure(parsed).imageEditing!.source.mediaType, 'image/png');
  assert.deepEqual(figure(parsed).imageEditing!.recipe, recipe);
  assert.equal(figure(parsed).imageEditing!.vector!.svg, artwork);
  const container = await buildOmiContainer(manuscript);
  assert.equal(container.validForExport, true, JSON.stringify(container.diagnostics));
  const reopened = await inspectOmiContainer(container.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === original.id)!.bytes, sourceBytes);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === edited.id)!.bytes, currentBytes);
  assert.equal(figure(reopened.manuscript!).imageEditing!.vector!.svg, artwork);
  assert.deepEqual(figure(reopened.manuscript!).imageEditing!.recipe, recipe);
  clearMemoryAssetCache();
  const native = await readLocalManuscriptBytes(encoder.encode(json));
  assert.deepEqual(await getAssetPayload(native.manuscript.id, original.id), sourceBytes);
  assert.deepEqual(await getAssetPayload(native.manuscript.id, edited.id), currentBytes);
  assert.equal(figure(native.manuscript).imageEditing!.vector!.svg, artwork);
  assert.equal(JSON.stringify(manuscript), before);
});

test('raster-backed SVG profiles reject unlinked drafts, invalid viewports, active artwork and incompatible asset metadata including history', async () => {
  const { manuscript, artwork } = await tracedRasterFixture();
  const unsafe = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><image href="https://example.invalid/private.png"/></svg>';
  for (const mutate of [
    (value: OmiManuscript) => { delete figure(value).imageEditing!.vector; },
    (value: OmiManuscript) => { figure(value).mediaType = 'image/png'; },
    (value: OmiManuscript) => { value.assets!.find(asset => asset.id === 'traced-svg')!.mediaType = 'image/png'; },
    (value: OmiManuscript) => { figure(value).imageEditing!.vector!.svg = artwork.replace('width="120"', 'width="121"'); },
    (value: OmiManuscript) => { figure(value).imageEditing!.source.width = 120.5; },
    (value: OmiManuscript) => { figure(value).imageEditing!.vector!.svg = unsafe; },
    (value: OmiManuscript) => { figure(value).src = inline(encoder.encode(unsafe)); },
    (value: OmiManuscript) => {
      const state = value.revisionHistory.revisions.at(-1)!.snapshot.state;
      const visual = findManuscriptBlock(state.sections, 'vector-figure')!.block.visual as OmiImageBlockData;
      visual.imageEditing!.vector!.svg = unsafe;
    },
  ]) {
    const copy = structuredClone(toPortableOmiManuscript(manuscript)) as unknown as OmiManuscript;
    mutate(copy);
    assert.throws(() => parseOmiJson(JSON.stringify(copy)), /[Ii]mage|SVG/);
  }
});

test('publication exports publish the traced SVG and exclude its preserved raster original', async () => {
  const { manuscript, sourceUrl, currentBytes } = await tracedRasterFixture();
  for (const html of [(await buildStandaloneHtmlExport(manuscript)).html, await buildPublicationHtmlArtifact(manuscript)]) {
    assert.ok(html.includes(inline(currentBytes)));
    assert.ok(!html.includes(sourceUrl));
    assert.doesNotMatch(html, /imageEditing/);
  }
  const archives = [zip((await buildHtmlPackage(manuscript)).bytes),
    zip(new Uint8Array(await (await buildJatsPackage(manuscript)).blob.arrayBuffer())),
    zip(buildOdtExport(await hydrateImageAssets(manuscript)).bytes), zip((await buildEpubPublicationExport(manuscript)).bytes)];
  for (const archive of archives) {
    const svgFiles = archive.names().filter(name => name.endsWith('.svg'));
    assert.equal(svgFiles.length, 1);
    assert.deepEqual(await archive.data(svgFiles[0]!), currentBytes);
    assert.equal(archive.names().filter(name => /\.(png|jpe?g|webp)$/.test(name)).length, 0);
  }
  const word = zip(buildDocxExport(await hydrateImageAssets(manuscript), {
    svgFallbacks: new Map([[figure(manuscript).src, png]]),
  }).bytes);
  const wordSvg = word.names().filter(name => name.endsWith('.svg'));
  assert.equal(wordSvg.length, 1);
  assert.deepEqual(await word.data(wordSvg[0]!), currentBytes);
  assert.match(await word.text('word/document.xml'), /<asvg:svgBlip\b/);
});

test('SVG editing profiles round trip exact originals, object drafts and derivatives through JSON and OMI containers', async () => {
  const { manuscript, original, edited } = await fixture();
  const before = JSON.stringify(manuscript);
  const portable = toPortableOmiManuscript(manuscript);
  assert.deepEqual(figure(parseOmiJson(JSON.stringify(portable))).imageEditing, figure(manuscript).imageEditing);
  const container = await buildOmiContainer(manuscript, async () => undefined);
  assert.equal(container.validForExport, true, JSON.stringify(container.diagnostics));
  const reopened = await inspectOmiContainer(container.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === original.id)!.bytes, originalBytes);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === edited.id)!.bytes, editedBytes);
  assert.equal(figure(reopened.manuscript!).imageEditing!.vector!.svg, editedXml);
  clearMemoryAssetCache();
  const opened = await readLocalManuscriptBytes(encoder.encode(serializeOmiJson(manuscript)));
  assert.deepEqual(await getAssetPayload(opened.manuscript.id, original.id), originalBytes);
  assert.deepEqual(await getAssetPayload(opened.manuscript.id, edited.id), editedBytes);
  assert.equal(JSON.stringify(manuscript), before);
});

test('a resized sheet keeps source dimensions and exact fractional artboard dimensions through OMI and JSON', async () => {
  const artboard = { width: 85 * 96 / 25.4, height: 120 * 96 / 25.4 };
  const { manuscript, original } = await fixture(artboard);
  const container = await buildOmiContainer(manuscript, async () => undefined);
  assert.equal(container.validForExport, true, JSON.stringify(container.diagnostics));
  const reopened = await inspectOmiContainer(container.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === original.id)!.bytes, originalBytes);
  for (const result of [reopened.manuscript!, parseOmiJson(serializeOmiJson(manuscript))]) {
    const state = figure(result).imageEditing!;
    assert.equal(state.source.width, 120); assert.equal(state.source.height, 80);
    const checked = inspectEditableSvg(state.vector!.svg, state.source);
    assert.deepEqual({ width: checked.width, height: checked.height }, artboard);
    assert.equal(state.vector?.svg, figure(manuscript).imageEditing!.vector!.svg);
  }
  for (const invalid of ['1 80 120', '2 80 120', '1 5000 5000', '']) {
    const copy = structuredClone(toPortableOmiManuscript(manuscript)) as unknown as OmiManuscript;
    const draft = figure(copy).imageEditing!.vector!;
    draft.svg = draft.svg.replace(/data-omi-artboard="[^"]+"/, 'data-omi-artboard="' + invalid + '"');
    assert.throws(() => parseOmiJson(JSON.stringify(copy)), /[Ii]mage|SVG/);
  }
});

test('portable SVG profiles reject mismatched media, viewport changes and active source/draft/current XML including history', async () => {
  const { manuscript } = await fixture();
  const unsafe = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><script>alert(1)</script></svg>';
  for (const mutate of [
    (value: OmiManuscript) => { figure(value).mediaType = 'image/png'; },
    (value: OmiManuscript) => { figure(value).imageEditing!.vector!.svg = editedXml.replace('width="120"', 'width="121"'); },
    (value: OmiManuscript) => { figure(value).imageEditing!.source.dataUrl = inline(encoder.encode(unsafe)); },
    (value: OmiManuscript) => { figure(value).imageEditing!.vector!.svg = unsafe; },
    (value: OmiManuscript) => { figure(value).src = inline(encoder.encode(unsafe)); },
    (value: OmiManuscript) => {
      const state = value.revisionHistory.revisions.at(-1)!.snapshot.state;
      const visual = findManuscriptBlock(state.sections, 'vector-figure')!.block.visual as OmiImageBlockData;
      visual.imageEditing!.vector!.svg = unsafe;
    },
  ]) {
    const copy = structuredClone(toPortableOmiManuscript(manuscript)) as unknown as OmiManuscript;
    mutate(copy);
    assert.throws(() => parseOmiJson(JSON.stringify(copy)), /[Ii]mage|SVG/);
  }
});

test('HTML, ODT, EPUB, HTML packages and JATS packages keep exact current SVG bytes and exclude separate originals', async () => {
  const { manuscript, original } = await fixture();
  const before = JSON.stringify(manuscript);
  for (const html of [(await buildStandaloneHtmlExport(manuscript)).html, await buildPublicationHtmlArtifact(manuscript)]) {
    assert.ok(html.includes(inline(editedBytes)));
    assert.ok(!html.includes(inline(originalBytes)));
    assert.doesNotMatch(html, /imageEditing|Original private label/);
  }
  const odt = buildOdtExport(await hydrateImageAssets(manuscript));
  const epub = await buildEpubPublicationExport(manuscript);
  const registeredEpub = await buildRegisteredExport('epub', manuscript);
  const htmlPackage = await buildHtmlPackage(manuscript);
  const jatsPackage = await buildJatsPackage(manuscript);
  const archives = [zip(odt.bytes), zip(epub.bytes), zip(new Uint8Array(await registeredEpub.blob.arrayBuffer())),
    zip(htmlPackage.bytes), zip(new Uint8Array(await jatsPackage.blob.arrayBuffer()))];
  for (const archive of archives) {
    const vectors = archive.names().filter(name => name.endsWith('.svg'));
    assert.equal(vectors.length, 1, archive.names().join(','));
    assert.deepEqual(await archive.data(vectors[0]!), editedBytes);
    assert.ok(!archive.names().some(name => name.includes(original.id)));
  }
  assert.match(await archives[0]!.text('content.xml'), /svg:width="1.25in" svg:height="0.8333333333333334in"/);
  assert.match(await archives[1]!.text('EPUB/package.opf'), /media-type="image\/svg\+xml"/);
  assert.equal(JSON.stringify(manuscript), before);
});

test('DOCX pairs current SVG with a PNG fallback and Word import selects the vector part', async () => {
  const { manuscript } = await fixture();
  const hydrated = await hydrateImageAssets(manuscript);
  assert.throws(() => buildDocxExport(hydrated), /PNG compatibility preview/);
  const result = buildDocxExport(hydrated, { svgFallbacks: new Map([[figure(hydrated).src, png]]) });
  const archive = zip(result.bytes);
  const vectors = archive.names().filter(name => name.endsWith('.svg'));
  const rasters = archive.names().filter(name => name.endsWith('.png'));
  assert.equal(vectors.length, 1);
  assert.equal(rasters.length, 1);
  assert.deepEqual(await archive.data(vectors[0]!), editedBytes);
  assert.deepEqual(await archive.data(rasters[0]!), png);
  const document = await archive.text('word/document.xml');
  assert.match(document, /<a:blip r:embed="rIdImage">/);
  assert.match(document, /<asvg:svgBlip[^>]+r:embed="rIdImageSvg"/);
  assert.match(await archive.text('[Content_Types].xml'), /ContentType="image\/svg\+xml"/);
  const relations = new Map([...((await archive.text('word/_rels/document.xml.rels')).matchAll(/<Relationship Id="([^"]+)"[^>]+Target="([^"]+)"/g))]
    .map(match => [match[1]!, { target: match[2]! }]));
  const imported = await prepareWordDrawings(document, { has: name => archive.has(name), bytes: name => archive.data(name), text: name => archive.text(name) }, relations);
  assert.equal(imported.images.size, 1);
  assert.equal([...imported.images.values()][0]!.mediaType, 'image/svg+xml');
  assert.equal([...imported.images.values()][0]!.src, inline(editedBytes));
});

test('unsafe SVG never enters hydrated or published bytes despite a matching asset checksum', async () => {
  const { manuscript } = await fixture();
  const bytes = encoder.encode('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><image href="https://example.invalid/private.png"/></svg>');
  const asset = await createAssetMetadata(bytes, { id: 'svg-unsafe', fileName: 'unsafe.svg', mediaType: 'image/svg+xml' });
  manuscript.assets!.push(asset);
  figure(manuscript).assetId = asset.id;
  figure(manuscript).src = inline(bytes);
  delete figure(manuscript).imageEditing;
  await putAssetPayload(manuscript.id, asset.id, bytes);
  await assert.rejects(hydrateImageAssets(manuscript));
  await assert.rejects(buildStandaloneHtmlExport(manuscript));
  await assert.rejects(buildPublicationHtmlArtifact(manuscript));
  await assert.rejects(buildHtmlPackage(manuscript));
  await assert.rejects(buildJatsPackage(manuscript));
  assert.throws(() => buildOdtExport(manuscript));
  const inlineManuscript = structuredClone(manuscript);
  delete figure(inlineManuscript).assetId;
  assert.throws(() => buildEpubExport(inlineManuscript));
  assert.throws(() => buildDocxExport(inlineManuscript, { svgFallbacks: new Map([[inline(bytes), png]]) }));
  assert.throws(() => readSvgImageDataUrl(inline(bytes)));
  await assert.rejects(svgImagePngFallback(bytes));
});

test('named swatches belong to the publication and survive JSON and OMI without entering the artwork', async () => {
  const { manuscript } = await fixture();
  const items = [{ name: 'Borító', rgb: '#7d1245' }];
  const nextValue = { version: 1, items };
  const updated = commitManuscriptRevision(manuscript, {
    ...extractManuscriptState(manuscript), extensions: { ...manuscript.extensions, [SWATCHES_KEY]: nextValue },
  }, {
    summary: 'Save color', timestamp: '2026-12-15T10:00:00.000Z',
    events: [{ operation: 'publication.template.set', targetId: manuscript.id, path: '/extensions/' + SWATCHES_KEY, nextValue }],
  });
  assert.deepEqual(readSwatches(parseOmiJson(serializeOmiJson(updated))), items);
  const container = await buildOmiContainer(updated, async () => undefined);
  assert.ok(container.validForExport, JSON.stringify(container.diagnostics));
  const reopened = await inspectOmiContainer(container.bytes);
  assert.ok(reopened.validForImport, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(readSwatches(reopened.manuscript!), items);
  assert.deepEqual(figure(reopened.manuscript!).imageEditing!.vector, figure(manuscript).imageEditing!.vector);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'svg-edited')!.bytes, editedBytes);
  assert.deepEqual(reopened.assets.find(asset => asset.metadata.id === 'svg-original')!.bytes, originalBytes);
});

test('parametric arcs and native markers reopen intact in OMI and JSON, separate from the source bytes', async () => {
  const shape = applyVectorDocumentEdit(editedXml, { type: 'add', kind: 'shape',
    settings: { ...defaultShape, kind: 'arc', sweep: 265 } });
  const id = inspectVectorDocument(shape).elements.at(-1)!.id;
  const marked = applyVectorDocumentEdit(shape, { type: 'arrows', id, settings: { start: 'dot', end: 'open', size: 5 } });
  const { manuscript, original } = await fixture(undefined, marked);
  const container = await buildOmiContainer(manuscript, async () => undefined);
  const plan = await inspectOmiContainer(container.bytes);
  assert.ok(plan.validForImport, JSON.stringify(plan.diagnostics));
  assert.deepEqual(plan.assets.find(asset => asset.metadata.id === original.id)!.bytes, originalBytes);
  for (const opened of [plan.manuscript!, parseOmiJson(serializeOmiJson(manuscript))]) {
    const saved = figure(opened).imageEditing!.vector!.svg;
    assert.equal(saved, marked);
    const item = inspectVectorDocument(saved).elements.find(element => element.id === id)!;
    assert.equal(readShape(item.attributes)?.sweep, 265);
    assert.deepEqual(item.arrows, { start: { kind: 'dot', size: 5 }, end: { kind: 'open', size: 5 } });
  }
});
