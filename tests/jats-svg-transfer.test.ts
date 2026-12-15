import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertJatsImageTransfer, inspectJatsSvg, isJatsSvgTransferSupported, JatsSvgProfileError,
  readJatsImageTransferCapability, type JatsImageTransferCapability,
} from '../server/src/contracts/jatsImageTransfer.ts';
import { createAssetMetadata, sha256Hex } from '../src/model/assets.ts';
import { putAssetPayload } from '../src/services/assetRepository.ts';
import { prepareOjsJatsImages } from '../src/services/publicationArtifact.ts';
import { inspectSvgImage } from '../src/services/svgImageEditing.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import type { OmiImageBlockData } from '../src/types/omi.ts';

const corpus = JSON.parse(readFileSync(new URL('./fixtures/omi-svg-static-v1.json', import.meta.url), 'utf8')) as {
  profile: string; cases: { id: string; svg: string; accepted: boolean; kind: 'valid' | 'invalid' | 'limit' | 'unsupported' }[];
};
const capability: JatsImageTransferCapability = {
  protocol: 'omi-jats-images/1', mediaTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff', 'image/bmp', 'image/svg+xml'],
  maxBytes: 24 * 1024 * 1024, maxImages: 100, svg: { profile: 'omi-svg-static/1', maxBytes: 4 * 1024 * 1024 },
};
const encoder = new TextEncoder();
const template = 'https://journal.example.test/index.php/review/omiIntegration/jatsImage/12/13/OMI_IMAGE_SHA256';
const bytes = (source: string) => encoder.encode(source);
const source = corpus.cases.find(item => item.id === 'outline-bezier-counters')!.svg;

for (const fixture of corpus.cases) test('shared PHP/TypeScript SVG profile: ' + fixture.id, () => {
  const input = bytes(fixture.svg), before = input.slice();
  if (fixture.accepted) {
    const inspected = inspectJatsSvg(input);
    assert.ok(inspected.width > 0 && inspected.height > 0);
    assert.doesNotThrow(() => inspectSvgImage(input));
  } else {
    assert.throws(() => inspectJatsSvg(input), (error: unknown) => error instanceof JatsSvgProfileError &&
      (fixture.kind === 'unsupported' ? error.reason === 'unsupported' : error.reason !== 'unsupported'));
    if (fixture.kind === 'unsupported') assert.doesNotThrow(() => inspectSvgImage(input));
  }
  assert.deepEqual(input, before, 'Admission must not sanitize or rewrite exact SVG bytes.');
});

test('the pinned OJS and OMP inspect example enables SVG only within its decoded limits', () => {
  const inspected = JSON.parse(readFileSync(new URL('./fixtures/omi-jats-images-1.json', import.meta.url), 'utf8'));
  assert.deepEqual(readJatsImageTransferCapability(inspected), inspected);
  assert.equal(isJatsSvgTransferSupported(inspected, inspected.svg.maxBytes), true);
  assert.equal(isJatsSvgTransferSupported(inspected, inspected.svg.maxBytes + 1), false);
});

test('native SVG requires explicit versioned capability and finite positive limits', () => {
  assert.equal(isJatsSvgTransferSupported(capability, bytes(source).length), true);
  for (const value of [undefined, null, [], {}, true, 'image/svg+xml',
    { ...capability, protocol: 'omi-jats-images/2' },
    { ...capability, mediaTypes: ['image/png'] },
    { ...capability, mediaTypes: ['image/svg+xml', 'image/svg+xml'] },
    { ...capability, mediaTypes: ['image/svg+xml', {}] },
    { ...capability, svg: undefined }, { ...capability, svg: { profile: 'omi-svg-static/2', maxBytes: 4096 } },
    { ...capability, svg: { profile: 'omi-svg-static/1', maxBytes: 0 } },
    ...[0, -1, NaN, Infinity, 1.5, '100'].flatMap(limit => [
      { ...capability, maxImages: limit }, { ...capability, maxBytes: limit },
    ]),
  ]) assert.equal(isJatsSvgTransferSupported(value, 1), false, JSON.stringify(value));
  assert.equal(isJatsSvgTransferSupported(capability, 4 * 1024 * 1024 + 1), false);
  assert.equal(isJatsSvgTransferSupported({ ...capability, maxBytes: 64 }, 65), false);
  assert.equal(readJatsImageTransferCapability({ ...capability, maxImages: 999, maxBytes: 2 ** 32 })!.maxImages, 100);
});

test('image admission applies destination count, decoded-size and media limits with legacy PNG compatibility', () => {
  assert.doesNotThrow(() => assertJatsImageTransfer([{ mediaType: 'image/png', byteLength: 128 }], undefined));
  assert.throws(() => assertJatsImageTransfer([{ mediaType: 'image/svg+xml', byteLength: 128 }], undefined), /capability/);
  assert.doesNotThrow(() => assertJatsImageTransfer([{ mediaType: 'image/svg+xml', byteLength: 128 }], capability));
  assert.throws(() => assertJatsImageTransfer([{ mediaType: 'image/png', byteLength: 129 }], { ...capability, maxBytes: 128 }), /size/);
  assert.throws(() => assertJatsImageTransfer(Array.from({ length: 2 }, () => ({ mediaType: 'image/png', byteLength: 16 })),
    { ...capability, maxImages: 1 }), /count/);
  assert.throws(() => assertJatsImageTransfer([{ mediaType: 'image/jpeg', byteLength: 16 }], { ...capability, mediaTypes: ['image/png'] }), /media type/);
  for (const byteLength of [0, -1, NaN, Infinity, 1.1]) assert.throws(() => assertJatsImageTransfer([{ mediaType: 'image/png', byteLength }], capability));
});

async function manuscript(xml = source, registered = true) {
  const input = bytes(xml), asset = await createAssetMetadata(input, { mediaType: 'image/svg+xml', fileName: 'ábra.svg' });
  const draft = createVersionedTestManuscript();
  const image: OmiImageBlockData = { kind: 'image', src: registered ? '' : 'data:image/svg+xml;base64,' + Buffer.from(input).toString('base64'),
    ...(registered ? { assetId: asset.id } : {}), fileName: asset.fileName, mediaType: 'image/svg+xml', alt: 'Synthetic vector proof' };
  draft.assets = registered ? [asset] : [];
  draft.sections = [{ id: 'vectors', title: 'Vector proof', blocks: [
    { id: 'figure-1', type: 'image', content: '', visual: image },
    { id: 'figure-2', type: 'image', content: '', visual: { ...image } },
  ] }];
  if (registered) await putAssetPayload(draft.id, asset.id, input);
  return { draft, input, asset };
}

test('native transfer keeps exact current bytes, outlines and metadata, binds and deduplicates references without modifying the manuscript', async () => {
  for (const registered of [true, false]) {
    const { draft, input, asset } = await manuscript(source, registered), before = JSON.stringify(draft);
    const result = await prepareOjsJatsImages(draft, draft.id, template, capability);
    assert.equal(result.images.length, 1);
    const image = result.images[0]!;
    assert.equal(image.mediaType, 'image/svg+xml');
    assert.equal(image.fileName, asset.fileName);
    assert.equal(image.sha256, await sha256Hex(input));
    assert.deepEqual(Buffer.from(image.contentBase64, 'base64'), Buffer.from(input));
    assert.deepEqual(result.warnings, []);
    for (const block of result.study.sections[0]!.blocks) {
      const visual = block.visual as OmiImageBlockData;
      assert.equal(visual.assetId, undefined);
      assert.equal(visual.src, template.replace('OMI_IMAGE_SHA256', image.sha256));
      assert.equal(visual.mediaType, 'image/svg+xml');
    }
    assert.equal(JSON.stringify(draft), before);
  }
});

test('current bytes must match the registered source digest and unsafe destinations are rejected before preparation', async () => {
  const { draft, asset } = await manuscript();
  draft.assets![0] = { ...asset, checksum: { ...asset.checksum, value: '0'.repeat(64) } };
  await assert.rejects(prepareOjsJatsImages(draft, draft.id, template, capability), /integrity mismatch/);
  for (const url of ['javascript:OMI_IMAGE_SHA256', 'https://user:password@journal.example/OMI_IMAGE_SHA256',
    'https://journal.example/OMI_IMAGE_SHA256#fragment', 'https://journal.example/OMI_IMAGE_SHA256/OMI_IMAGE_SHA256']) {
    await assert.rejects(prepareOjsJatsImages(draft, draft.id, url, capability), /Invalid JATS image URL/);
  }
});

test('invalid and excessive SVG is rejected before PNG fallback for both legacy and native destinations', async () => {
  for (const id of ['script', 'external-paint', 'excessive-mask', 'excessive-mask-percent', 'excessive-mask-work']) {
    const { draft } = await manuscript(corpus.cases.find(item => item.id === id)!.svg);
    for (const destination of [undefined, capability]) {
      await assert.rejects(prepareOjsJatsImages(draft, draft.id, template, destination), (error: unknown) =>
        error instanceof Error && !/browser canvas|compatibility rendering/.test(error.message), id);
    }
  }
  // Duplicate inline declarations are outside the strict transport grammar;
  // they must not be reinterpreted as a rasterization request after inspection.
  const { draft } = await manuscript(corpus.cases.find(item => item.id === 'css-duplicate')!.svg);
  await assert.rejects(prepareOjsJatsImages(draft, draft.id, template, capability),
    (error: unknown) => error instanceof JatsSvgProfileError && error.reason === 'invalid');
});

test('the common profile bounds malformed encodings, nesting, breadth, geometry, text and total bytes', () => {
  const wrap = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${body}</svg>`;
  const fixtures = [
    new Uint8Array([0xff, 0xfe, 0, 0]), Buffer.from(source, 'utf16le'),
    bytes(wrap('<g>'.repeat(49) + '</g>'.repeat(49))),
    bytes(wrap('<path/>'.repeat(16_384))),
    bytes(wrap('<path d="M0 0' + ' Z'.repeat(100_001) + '"/>')),
    bytes(wrap('<text>' + 'ő'.repeat(32_769) + '</text>')),
    bytes(wrap('<!--' + 'a'.repeat(4 * 1024 * 1024) + '-->')),
    bytes(wrap('<defs><linearGradient id="g "/></defs><rect fill="url(#g)"/>')),
  ];
  for (const input of fixtures) assert.throws(() => inspectJatsSvg(input), JatsSvgProfileError);
});

test('UTF-8 filename limit matches the PHP receiver instead of a character count', async () => {
  const { draft, asset } = await manuscript();
  draft.assets![0] = { ...asset, fileName: 'ő'.repeat(89) + '.svg' };
  await assert.rejects(prepareOjsJatsImages(draft, draft.id, template, capability), /filename/);
});

test('geometry exactly at the shared limit is accepted without charging viewport calculations twice', () => {
  const path = '<path d="M0 0' + 'H1'.repeat(24_998) + '"/>';
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${path}${path}</svg>`;
  assert.doesNotThrow(() => inspectJatsSvg(bytes(source)));
  assert.throws(() => inspectJatsSvg(bytes(source.replace('width="10"', 'opacity=".5" width="10"'))),
    (error: unknown) => error instanceof JatsSvgProfileError && error.reason === 'limit');
});

test('xmldom repairs cannot admit malformed XML to native SVG or PNG rendering', () => {
  const wrap = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${body}</svg>`;
  for (const source of [wrap('<text>]]></text>'), wrap('<path / >')]) {
    assert.throws(() => inspectJatsSvg(bytes(source)), JatsSvgProfileError);
    assert.throws(() => inspectSvgImage(bytes(source)), /XML/);
  }
  const legal = bytes(wrap('<desc data-note="]]>"><![CDATA[&#0; literal]]></desc><!-- ]]> is literal here -->'));
  assert.doesNotThrow(() => inspectJatsSvg(legal));
  assert.doesNotThrow(() => inspectSvgImage(legal));
});
