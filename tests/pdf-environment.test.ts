import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPrintProductionSettings } from '../src/model/printProduction.ts';
import { getPublicationCoverSheet } from '../src/model/publicationCoverSheet.ts';
import { createFrameLayout, FRAME_LAYOUT_EXTENSION, RECTANGLE_POINTS } from '../src/model/publicationFrames.ts';
import { createPublicationMatter, PUBLICATION_MATTER_EXTENSION } from '../src/model/publicationMatter.ts';
import { createPublicationMatterFrame } from '../src/model/publicationMatterFrames.ts';
import { parsePdfEnvironment, type PdfEnvironment } from '../src/services/pdfEnvironmentProtocol.ts';
import { InvalidPdfReference, readPdfReference, reviewPdfEnvironment } from '../src/services/pdfEnvironmentReview.ts';
import { clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';

const body = { family: 'EB Garamond', versions: [65536, 65538] };
const printer = { condition: 'fogra51', version: '4.3.0', sha256: 'a'.repeat(64) };
const value = {
  protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  fonts: [body], iccProfiles: [printer],
};
const parse = (data: unknown) => parsePdfEnvironment(Buffer.from(JSON.stringify(data)));
const manifest = parse(value);
const environment = { digest: 'c'.repeat(64), manifest };

test('only unambiguous bounded UTF-8 data with the exact renderer contract is accepted', () => {
  const json = JSON.stringify(value);
  assert.deepEqual(parsePdfEnvironment(Buffer.from(json + '\n')), value);
  for (const raw of ['{}', 'null', '[]', ' ' + json, json + '\n\n', '\ufeff' + json,
    '{"fonts":[],' + json.slice(1), '{"protocol":"other",' + json.slice(1),
    json.split('"versions":').join('"versions":[1],"versions":')]) {
    assert.throws(() => parsePdfEnvironment(Buffer.from(raw)));
  }
  for (const change of [{ protocol: 'omi-pdf-environment/2' }, { renderer: 'other' }, { rendererVersion: '11.0.5' },
    { url: 'https://other.example.test' }, { fonts: null }, { iccProfiles: {} }]) assert.throws(() => parse({ ...value, ...change }));
  assert.throws(() => parsePdfEnvironment(Buffer.alloc(65537)));
  assert.throws(() => parsePdfEnvironment(Buffer.from([0xff])));
  assert.ok([manifest, manifest.fonts, manifest.fonts[0], manifest.fonts[0].versions, manifest.iccProfiles, manifest.iccProfiles[0]].every(Object.isFrozen));
});

test('reject duplicate font names, paths, controls, ambiguous revisions and unbounded lists', () => {
  const fonts = Array.from({ length: 128 }, (_, i) => ({ family: 'Árvíz ' + i, versions: [0, 0xffffffff] }));
  assert.equal(parse({ ...value, fonts }).fonts.length, 128);
  for (const invalid of [[...fonts, body], [body, { ...body, family: 'eb  GARAMOND' }],
    [fonts[0], { ...body, family: 'A\u0301rvíz 0' }], [{ ...body, path: 'file' }],
    ...['', ' ', ' word', 'a/b', 'x\u202ey', 'a\nb', 'a'.repeat(129)].map(family => [{ ...body, family }]),
    ...[[], [65536, 65536], [0x100000000], [-1], [1.1], ['42'], Array.from({ length: 33 }, (_, i) => i)]
      .map(versions => [{ ...body, versions }])]) {
    assert.throws(() => parse({ ...value, fonts: invalid }));
  }
});

test('one distinct pinned printer profile per known condition, version 2 or 4 only', () => {
  const profiles = ['fogra51', 'fogra52', 'fogra39', 'printer-cmyk'].map(condition => ({ ...printer, condition }));
  assert.equal(parse({ ...value, iccProfiles: profiles }).iccProfiles.length, 4);
  for (const invalid of [[...profiles, printer], [printer, printer],
    ...[{ condition: 'FOGRA51' }, { version: '4.10.0' }, { version: '3.0.0' }, { sha256: 'x'.repeat(64) },
      { sha256: 'A'.repeat(64) }, { sha256: 'a'.repeat(63) }, { file: '/hidden.icc' }].map(change => [{ ...printer, ...change }])]) {
    assert.throws(() => parse({ ...value, iccProfiles: invalid }));
  }
});

test('publication and editorial views use their own declarations, respecting author overrides and CSS generic families', () => {
  const style = clonePublicationStyleTemplate();
  const manuscript = createTestManuscript();
  style.fonts.note.family = 'Note';
  style.paragraphStyles.items[0].properties.fontFamily = 'Heading';
  const html = ['EB  garamond', 'serif', 'O&#39;Connor &amp; Sons', 'Note']
    .map(name => '<span data-omi-source-font="' + name + '">Test</span>').join('');
  const report = reviewPdfEnvironment(manuscript, 'publication', style, html, environment);
  assert.deepEqual(report.missing, ['Note', 'Heading', "O'Connor & Sons"]);
  assert.ok(report.needsAcknowledgement);
  assert.deepEqual(report.icc, printer);
  style.overrideAuthorFonts = true;
  assert.deepEqual(reviewPdfEnvironment(manuscript, 'publication', style, html, environment).missing, ['Note', 'Heading']);
  assert.deepEqual(reviewPdfEnvironment(manuscript, 'editorial', style, html, environment).missing, ['Georgia', "O'Connor & Sons", 'Note']);
});

test('only effective matter and its text frames count, excluding separate layout and replaced cover drafts', () => {
  const manuscript = createTestManuscript();
  const style = clonePublicationStyleTemplate();
  const standalone = createFrameLayout();
  standalone.styles[0].properties.fontFamily = 'Separate layout';
  standalone.stories.push({ id: 's', name: 'S', text: 'Separate text' });
  standalone.frames.push({ id: 'f', name: 'F', kind: 'text', page: 0, storyId: 's', styleId: standalone.styles[0].id,
    widthMm: 35, heightMm: 25, xMm: 10, yMm: 10, rotation: 0, shape: 'rectangle', points: structuredClone(RECTANGLE_POINTS) });
  const matter = createPublicationMatter(manuscript);
  const old = matter.pages.find(page => page.kind === 'front-cover')!;
  old.enabled = true;
  old.appearance.fontFamily = 'Old cover';
  const sheet = getPublicationCoverSheet(matter, 'cover-outside', 150, 240);
  const frame = createPublicationMatterFrame('text', 150, 240);
  frame.content = old.content;
  frame.style.fontFamily = 'Cover title';
  sheet.frames = [frame];
  matter.pages.push(sheet);
  manuscript.extensions = { [PUBLICATION_MATTER_EXTENSION]: matter, [FRAME_LAYOUT_EXTENSION]: standalone };
  const page = '<section data-publication-matter="cover-outside"></section>';
  assert.deepEqual(reviewPdfEnvironment(manuscript, 'publication', style, page, environment).missing, ['Cover title']);
  assert.deepEqual(reviewPdfEnvironment(manuscript, 'publication', style, '', environment).missing, []);
  sheet.enabled = false;
  assert.deepEqual(reviewPdfEnvironment(manuscript, 'publication', style, page, environment).missing, []);
});

test('legacy provider and partial inventories require explicit acceptance, absent ICC alone does not', () => {
  const manuscript = createTestManuscript();
  const style = clonePublicationStyleTemplate();
  assert.ok(reviewPdfEnvironment(manuscript, 'publication', style, '', null).needsAcknowledgement);
  const html = Array.from({ length: 130 }, (_, i) => '<span data-omi-source-font="C' + i + '">x</span>').join('');
  const partial = reviewPdfEnvironment(manuscript, 'publication', style, html, environment, manifest);
  assert.equal(partial.families.length, 128);
  assert.equal(partial.incomplete, true);
  assert.equal(partial.blocked, true);
  style.printProduction = { ...defaultPrintProductionSettings(), condition: 'fogra52', standard: 'pdfx-1a' };
  const report = reviewPdfEnvironment(manuscript, 'publication', style, '', environment);
  assert.equal(report.standard, 'pdfx-1a');
  assert.equal(report.condition, 'fogra52');
  assert.equal(report.icc, undefined);
  assert.equal(report.needsAcknowledgement, false);
  assert.equal(report.blocked, false);
});

test('locally approved references compare exact requested revision sets and profile bytes without rounding', async () => {
  const style = clonePublicationStyleTemplate();
  const manuscript = createTestManuscript();
  function compare(reference: PdfEnvironment) {
    return reviewPdfEnvironment(manuscript, 'publication', style, '', environment, reference);
  }
  const ref = await readPdfReference(new Blob([JSON.stringify(value)]));
  assert.equal(compare(ref).blocked, false);
  assert.ok(reviewPdfEnvironment(manuscript, 'publication', style, '', null, ref).blocked);
  const fonts = [{ family: 'eb garamond', versions: [65538, 65536] }, { family: 'Unused', versions: [1] }];
  assert.equal(compare(parse({ ...value, fonts, iccProfiles: [] })).blocked, false);
  for (const versions of [[65537, 65536], [65536], [65536, 65538, 0], [0]]) {
    const result = compare(parse({ ...value, fonts: [{ ...body, versions }] }));
    assert.equal(result.blocked, true);
    assert.deepEqual(result.different, ['EB Garamond']);
  }
  for (const changed of [{ version: '2.1.0' }, { condition: 'printer-cmyk' }, { sha256: 'f'.repeat(64) }]) {
    const result = compare(parse({ ...value, iccProfiles: [{ ...printer, ...changed }] }));
    assert.equal(result.blocked, true);
    assert.equal(result.iccMismatch, true);
  }
  const iccOnly = parse({ ...value, fonts: [] });
  assert.equal(compare(iccOnly).blocked, false);
  const missing = reviewPdfEnvironment(manuscript, 'editorial', style, '', environment, iccOnly);
  assert.equal(missing.blocked, false);
  assert.equal(missing.needsAcknowledgement, true);
});

test('bad, empty and oversized references cannot silently downgrade to a warning', async () => {
  for (const blob of [new Blob(), new Blob(['{}']), new Blob([JSON.stringify({ ...value, fonts: [], iccProfiles: [] })]),
    new Blob([Buffer.alloc(65537)])]) await assert.rejects(readPdfReference(blob), InvalidPdfReference);
});
