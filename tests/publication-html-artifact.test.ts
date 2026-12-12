import assert from 'node:assert/strict';
import test from 'node:test';
import { createTextBox } from '../src/model/textBoxes.ts';
import { createImageBlock } from '../src/model/visualBlocks.ts';
import { assetPath, createAssetMetadata } from '../src/model/assets.ts';
import { createDocumentStructureProfile } from '../src/model/documentProfile.ts';
import { putAssetPayload } from '../src/services/assetRepository.ts';
import { buildPublicationHtmlArtifact, inlinePublicationArtifactImages } from '../src/services/publicationHtmlArtifact.ts';
import { createHtmlGalleyStudy } from './fixtures/htmlGalleyStudy.ts';

test('demo study produces a portable semantic HTML publication artifact', async () => {
  const html = await buildPublicationHtmlArtifact(createHtmlGalleyStudy());
  assert.match(html, /<html lang="hu">/);
  assert.match(html, /A strukturált kézirattól/);
  // Responsive tables carry presentation attributes. Verify their semantics
  // without requiring an attribute-free opening tag.
  const table = html.match(/<table(?:\s[^>]*)?>[\s\S]*?<\/table>/)?.[0];
  assert.ok(table, 'The publication artifact must contain a semantic HTML table.');
  assert.match(table, /<thead>[\s\S]*?<th\b[^>]*>[\s\S]*?Elem[\s\S]*?<\/th>/);
  assert.match(table, /<tbody>[\s\S]*?Szemantikus HTML[\s\S]*?<\/tbody>/);
  assert.match(html, /<style>/);
  assert.doesNotMatch(html, /<script|<link|<iframe/);
});

test('HTML publication artifacts retain responsive table widths and font settings', async () => {
  const manuscript = createHtmlGalleyStudy();
  const table = manuscript.sections.flatMap((section) => section.blocks)
    .find((block) => block.id === 'demo-table')?.visual;
  assert.equal(table?.kind, 'table');
  if (table?.kind !== 'table') throw new Error('Missing table fixture.');
  table.columnWidths = [30, 70];
  table.fontSizeReduction = 0;

  const html = await buildPublicationHtmlArtifact(manuscript);
  assert.match(html, /<table\s[^>]*--omi-table-font-reduction:0/);
  assert.match(html, /<colgroup><col style="width:30%"><col style="width:70%"><\/colgroup>/);
});

test('embeds checked raster payloads and rejects missing or changed images', async () => {
  const manuscript = createHtmlGalleyStudy();
  const bytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64'));
  const asset = await createAssetMetadata(bytes, { id: 'galley-pixel', mediaType: 'image/png', fileName: 'sample.png' });
  manuscript.assets = [asset];
  manuscript.sections[0]!.blocks.push({ id: 'demo-image', type: 'image', content: '', visual: { kind: 'image', assetId: asset.id, src: '', mediaType: asset.mediaType, fileName: asset.fileName, alt: 'Test pixel' } });
  await assert.rejects(buildPublicationHtmlArtifact(manuscript), /integrity/);
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const html = await buildPublicationHtmlArtifact(manuscript);
  assert.match(html, /src="data:image\/png;base64,/);
  assert.doesNotMatch(html, /src="media\//);
  await putAssetPayload(manuscript.id, asset.id, new Uint8Array([1]));
  await assert.rejects(buildPublicationHtmlArtifact(manuscript), /integrity/);
});

test('does not render an edited volume through the study HTML publication renderer', async () => {
  const manuscript = createHtmlGalleyStudy();
  manuscript.documentStructure = createDocumentStructureProfile('volume');
  await assert.rejects(buildPublicationHtmlArtifact(manuscript), /standalone study/);
});

test('labelled figures embed the verified background without rewriting ordinary hyperlinks', async () => {
  const manuscript = createHtmlGalleyStudy();
  const bytes = Uint8Array.of(1, 2, 3);
  const asset = await createAssetMetadata(bytes, { id: 'annotated', mediaType: 'image/png' });
  manuscript.assets = [asset];
  manuscript.sections[0]!.blocks.push(createImageBlock({
    assetId: asset.id, src: '', mediaType: asset.mediaType, alt: 'Plate', textBoxes: [createTextBox('Legend')],
  }));
  await assert.rejects(buildPublicationHtmlArtifact(manuscript), /integrity/);
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const html = await buildPublicationHtmlArtifact(manuscript);
  assert.match(html, /<image href="data:image\/png;base64,AQID"/);
  assert.match(html, /Legend/);
  assert.doesNotMatch(html, /href="media\//);

  const link = `<a href="${assetPath(asset)}">Eredeti ábra</a>`;
  const mixed = link + `<img src="${assetPath(asset)}"><svg><image width="80" href="${assetPath(asset)}"/></svg>`;
  const embedded = await inlinePublicationArtifactImages(mixed, manuscript);
  assert.ok(embedded.startsWith(link));
  assert.equal(embedded.match(/data:image\/png;base64,AQID/g)?.length, 2);
  const limit = Buffer.byteLength(embedded);
  assert.equal(await inlinePublicationArtifactImages(mixed, manuscript, limit), embedded);
  await assert.rejects(inlinePublicationArtifactImages(mixed, manuscript, limit - 1), /exceeds/);
  await assert.rejects(inlinePublicationArtifactImages('<svg><image href="https://example.test/plate"/></svg>', manuscript), /Import remote images/);
  await putAssetPayload(manuscript.id, asset.id, Uint8Array.of(3, 2, 1));
  await assert.rejects(buildPublicationHtmlArtifact(manuscript), /integrity/);
});

test('offline printing reads only the selected container and never borrows a previous document’s images', async () => {
  const { buildOmiContainer } = await import('../src/services/omiContainer.ts');
  const { toPortableOmiManuscript } = await import('../src/services/omiPortableFormat.ts');
  const { extractManuscriptState, createInitialVersioningEnvelope } = await import('../src/model/versioning.ts');
  const { readOfflinePrintFile } = await import('../src/offlinePrint/read.ts');
  const state = extractManuscriptState(createHtmlGalleyStudy());
  const bytes = Uint8Array.of(1, 2, 3);
  const asset = await createAssetMetadata(bytes, { id: 'local-plate', mediaType: 'image/png' });
  state.assets = [asset];
  state.sections[0]!.blocks.push(createImageBlock({
    assetId: asset.id, src: '', mediaType: asset.mediaType, alt: 'Plate', textBoxes: [createTextBox('Caption')],
  }));
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Test', timestamp: state.updatedAt }) };
  const output = await buildOmiContainer(manuscript, async () => bytes);
  await putAssetPayload(manuscript.id, asset.id, Uint8Array.of(3, 2, 1));
  const result = await readOfflinePrintFile(new File([output.blob], 'study.omi'));
  assert.match(result.html, /<image href="data:image\/png;base64,AQID"/);
  assert.match(result.html, /Caption/);
  assert.equal(result.defaultStyle, true);
  // Even an identical payload outside this file must not be used by a JSON-only print job.
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const json = JSON.stringify(toPortableOmiManuscript(manuscript));
  await assert.rejects(readOfflinePrintFile(new File([json], 'study.omi.json')), /integrity/);
});

test('offline file admission rejects unsupported or oversized inputs before reading', async () => {
  const { offlineLimits, readOfflinePrintFile } = await import('../src/offlinePrint/read.ts');
  for (const [name, size] of [['bad.omi', offlineLimits.package + 1], ['bad.omi.json', offlineLimits.json + 1],
    ['other.html', 1], ['empty.omi', 0]] as const) {
    let accessed = false;
    await assert.rejects(readOfflinePrintFile({ name, size, arrayBuffer() {
      accessed = true;
      throw new Error('Unexpected read');
    } } as File), /File size|Unsupported file/);
    assert.equal(accessed, false);
  }
});
