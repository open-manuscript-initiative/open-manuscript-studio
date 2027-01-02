import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { buildStandaloneHtmlExport } from '../src/services/exportStandaloneHtml.ts';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { createNoteAnnotation } from '../src/model/notes.ts';
import { searchNoteText } from '../src/model/noteSearch.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import { stageUpdateNote } from '../src/app/noteActions.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { readLocalManuscriptBytes } from '../src/services/localManuscriptImport.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { buildSelectedPdfSource } from '../src/services/exportPdf.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createComputedField, resolveComputedField } from '../src/model/computedFields.ts';
import { assetPath, createAssetMetadata } from '../src/model/assets.ts';
import { putAssetPayload } from '../src/services/assetRepository.ts';
import { evaluateJatsPublicationRelease } from '../src/services/jatsReleaseGate.ts';
import { createHash } from 'node:crypto';
import { executeWorkstationJatsValidation } from '../server/src/services/workstationPublicationValidation.ts';

import { createOjsIssueHandoffFixture } from './fixtures/ojsIssueHandoff.ts';
import { createJournalIssueFromOjsHandoff } from '../src/integrations/ojs/importOjsIssue.ts';
import { projectIssueStudyForExport } from '../src/model/issueStudyExport.ts';
import { getParentSectionId } from '../src/model/sectionStructure.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import { createEquationBlock } from '../src/model/visualBlocks.ts';
import { buildJatsPackage } from '../src/services/exportJatsPackage.ts';
import { validateJats4rProfile } from '../src/services/jats4rProfileValidator.ts';
import {
  JATS_VALIDATION_DTD_FILE,
  validateJats14ArticleAuthoring,
} from '../server/src/services/jatsValidator.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('mathematics MathML stays valid against the pinned JATS MathML3 DTD', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.sections[0].blocks.push(...[
    'x_i^2 + \\frac{12.5}{\\sqrt[3]{x}}',
    '\\sum_{i=1}^{n} x_i + \\int_0^1 f(x)\\,dx',
    '\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}',
    '\\begin{cases}x^2 & x\\ge 0 \\\\ -x & x<0\\end{cases}',
    '\\begin{aligned}a+b &= c \\\\ a &= c-b\\end{aligned}',
    '\\phantom{x} + \\smash{y}',
  ].map((source) => createEquationBlock(source)));
  const rendered = renderJatsArticle(manuscript);
  assert.equal(rendered.validForExport, true, JSON.stringify(rendered.diagnostics));
  const validation = await validateJats14ArticleAuthoring(rendered.xml);
  assert.equal(validation.valid, true, validation.diagnostics.map((item) => item.message).join('\n'));
});

test('generated OMI JATS passes the pinned JATS 1.4 Article Authoring MathML3 DTD', async () => {
  const manuscript = createVersionedTestManuscript();
  const rendered = renderJatsArticle(manuscript);
  assert.equal(rendered.validForExport, true);
  assert.match(
    rendered.xml,
    new RegExp(JATS_VALIDATION_DTD_FILE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );

  const validation = await validateJats14ArticleAuthoring(rendered.xml);
  assert.equal(
    validation.valid,
    true,
    validation.diagnostics.map((item) => item.message).join('\n'),
  );
  assert.equal(validation.version, '1.4');
  assert.equal(validation.tagSet, 'articleauthoring');
  assert.equal(validation.schema, 'DTD');
  assert.equal(validation.schemaVariant, 'MathML3');
});


test('JATS4R-oriented permissions remain valid against the pinned DTD', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.metadata = {
    rights: { en: 'This work is licensed under CC BY 4.0.' },
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    copyrightHolder: { en: 'Open Manuscript Institute' },
    copyrightYear: 2026,
  };

  const rendered = renderJatsArticle(manuscript);
  assert.match(rendered.xml, /<permissions>/);
  assert.match(rendered.xml, /<ali:license_ref>/);

  const validation = await validateJats14ArticleAuthoring(rendered.xml);
  assert.equal(
    validation.valid,
    true,
    validation.diagnostics.map((item) => item.message).join('\n'),
  );
});

test('JATS package externalizes image data and validates accessible figure markup', async () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]?.blocks[0];
  assert.ok(block);
  block.type = 'figure';
  block.visual = {
    kind: 'image',
    src: 'data:image/png;base64,aGVsbG8=',
    mediaType: 'image/png',
    fileName: 'figure.png',
    alt: 'A sample figure',
    caption: 'Sample caption',
  };

  const packaged = await buildJatsPackage(manuscript);
  assert.equal(packaged.validForExport, true, packaged.diagnostics.map((item) => item.message).join('\n'));
  assert.match(packaged.fileName, /\.jats\.zip$/);
  assert.match(packaged.xml, /<caption><title>Figure 1<\/title><p>Sample caption<\/p><\/caption>/);
  assert.match(packaged.xml, /<alt-text>A sample figure<\/alt-text><graphic xlink:href="media\/images\//);
  assert.doesNotMatch(packaged.xml, /data:image\/png/);
  assert.match(packaged.xml, /mimetype="image" mime-subtype="png"\/>/);
  const archiveText = new TextDecoder().decode(await packaged.blob.arrayBuffer());
  assert.match(archiveText, /media\/images\/[a-z0-9-]+-figure\.png/);
  assert.ok(archiveText.includes('hello'), 'image bytes are included in the package');
  assert.equal(manuscript.sections[0]?.blocks[0]?.visual?.kind === 'image'
    ? manuscript.sections[0].blocks[0].visual.src
    : '', 'data:image/png;base64,aGVsbG8=');

  const profile = validateJats4rProfile(packaged.xml);
  assert.equal(profile.valid, true, profile.diagnostics.map((item) => item.message).join('\n'));
  const validation = await validateJats14ArticleAuthoring(packaged.xml);
  assert.equal(validation.valid, true, validation.diagnostics.map((item) => item.message).join('\n'));
});

test('JATS export remains a standalone XML file when it has no image assets', async () => {
  const result = await buildJatsPackage(createVersionedTestManuscript());
  assert.equal(result.mediaType, 'application/xml');
  assert.match(result.fileName, /\.jats\.xml$/);
  assert.equal(await result.blob.text(), result.xml);
});

test('conformance-matrix stable rich-text constructs remain valid against the pinned DTD', async () => {
  const manuscript = createVersionedTestManuscript();
  const section = manuscript.sections[0];
  assert.ok(section);

  section.blocks = [{
    id: 'conformance-rich-text',
    type: 'paragraph',
    content: JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' underline', marks: [{ type: 'omiUnderline' }] },
            { type: 'text', text: ' small caps', marks: [{ type: 'omiSmallCaps' }] },
            { type: 'text', text: ' code', marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'blockquote',
          content: [{
            type: 'paragraph',
            content: [{ type: 'text', text: 'Quoted text' }],
          }],
        },
        {
          type: 'orderedList',
          content: [{
            type: 'listItem',
            content: [{
              type: 'paragraph',
              content: [{ type: 'text', text: 'First item' }],
            }],
          }],
        },
        {
          type: 'codeBlock',
          content: [{ type: 'text', text: 'const answer = 42;' }],
        },
      ],
    }),
  }];

  const rendered = renderJatsArticle(manuscript);
  assert.equal(rendered.validForExport, true);
  assert.match(rendered.xml, /<underline>/);
  assert.match(rendered.xml, /<sc>/);
  assert.match(rendered.xml, /<disp-quote/);
  assert.match(rendered.xml, /<list[^>]+list-type="order"/);
  assert.match(rendered.xml, /<preformat/);

  const validation = await validateJats14ArticleAuthoring(rendered.xml);
  assert.equal(
    validation.valid,
    true,
    validation.diagnostics.map((item) => item.message).join('\n'),
  );
});

test('DTD validation rejects structurally invalid but well-formed JATS', async () => {
  const manuscript = createVersionedTestManuscript();
  const rendered = renderJatsArticle(manuscript);
  const invalidXml = rendered.xml.replace(
    /<article-title>[\s\S]*?<\/article-title>/,
    '<not-an-article-title>Invalid</not-an-article-title>',
  );

  const validation = await validateJats14ArticleAuthoring(invalidXml);
  assert.equal(validation.valid, false);
  assert.equal(
    validation.diagnostics.some((item) => item.code === 'dtd-validity-error'),
    true,
  );
});

test('validator ignores submitted remote DTD locations and uses the pinned local DTD', async () => {
  const manuscript = createVersionedTestManuscript();
  const rendered = renderJatsArticle(manuscript);
  const remote = rendered.xml.replace(
    /<!DOCTYPE article SYSTEM "[^"]+">/,
    '<!DOCTYPE article SYSTEM "https://invalid.example.test/evil.dtd">',
  );

  const validation = await validateJats14ArticleAuthoring(remote);
  assert.equal(
    validation.valid,
    true,
    validation.diagnostics.map((item) => item.message).join('\n'),
  );
});

test('validator rejects input-side entity declarations and internal subsets', async () => {
  const malicious =
    '<?xml version="1.0"?><!DOCTYPE article [<!ENTITY x "expanded">]><article dtd-version="1.4"><front><article-meta><title-group><article-title>&x;</article-title></title-group></article-meta></front></article>';

  const validation = await validateJats14ArticleAuthoring(malicious);
  assert.equal(validation.valid, false);
  assert.equal(validation.diagnostics[0]?.code, 'unsafe-xml');
  const internalSubset = await validateJats14ArticleAuthoring('<!DOCTYPE article [<!ELEMENT article ANY>]><article/>');
  assert.equal(internalSubset.valid, false);
  assert.equal(internalSubset.diagnostics[0]?.code, 'unsafe-xml');
});

test('both full-text OJS issue articles validate independently against the pinned JATS DTD', async () => {
  const issue = createJournalIssueFromOjsHandoff(createOjsIssueHandoffFixture(), 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  assert.equal(roots.length, 2);
  for (const root of roots) {
    const article = projectIssueStudyForExport(issue, root.id);
    const { xml } = renderJatsArticle(article);
    const validation = await validateJats14ArticleAuthoring(xml);
    assert.equal(validation.valid, true, JSON.stringify({ title: root.title, diagnostics: validation.diagnostics }));
  }
});

test('OJS illustration transfer isolates identically named figure files and revisions', async t => {
  const { prepareIssueStudyPublication } = await import('../src/services/issueStudyPublication.ts');
  const { createAssetMetadata } = await import('../src/model/assets.ts');
  const { putAssetPayload } = await import('../src/services/assetRepository.ts');
  const issue = createJournalIssueFromOjsHandoff(createOjsIssueHandoffFixture(), 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  const png = [
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg+M8AAAICAQB7CYF4AAAAAElFTkSuQmCC',
  ];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (_url === '/api/v1/publication/compute-policy' && init.method === 'GET') return Response.json({
      protocol: 'omi-server-compute-policy/1', mode: 'shared',
      operations: { renderPdf: true, pressPdf: true, pressProof: true, inspectPdf: true, slicePdf: true, importPdf: true, validateJats: true },
    });
    const { xml } = JSON.parse(String(init.body));
    return Response.json(await validateJats14ArticleAuthoring(xml));
  });
  async function figure(index: number, colour: number) {
    const bytes = Buffer.from(png[colour]!, 'base64');
    const asset = await createAssetMetadata(bytes, { fileName: 'abra.png', mediaType: 'image/png' });
    (issue.assets ??= []).push(asset);
    await putAssetPayload(issue.id, asset.id, bytes);
    const root = roots[index]!;
    root.blocks = [...root.blocks.filter(block => block.id !== 'illustration-' + index), {
      id: 'illustration-' + index, type: 'figure', content: '', visual: {
        kind: 'image', assetId: asset.id, src: '', mediaType: 'image/png', fileName: 'abra.png', alt: 'Színes ábra', caption: '1. ábra',
      },
    }];
  }
  async function prepare(index: number) {
    const prefix = 'https://journal.example/index.php/sample/omiIntegration/jatsImage/' + (12 + index * 2) + '/' + (13 + index * 2) + '/';
    const result = await prepareIssueStudyPublication(issue, roots[index]!.id, ['jats'], { jatsImageUrlTemplate: prefix + 'OMI_IMAGE_SHA256' });
    const output = result.artifacts[0]!;
    assert.equal(output.jatsImages?.length, 1);
    const image = output.jatsImages![0]!;
    assert.equal(image.fileName, 'abra.png');
    assert.ok(output.previewText!.includes('xlink:href="' + prefix + image.sha256 + '"'));
    assert.equal((await validateJats14ArticleAuthoring(output.previewText!)).valid, true);
    return { image, xml: output.previewText! };
  }
  await figure(0, 0);
  await figure(1, 1);
  const a = await prepare(0), b = await prepare(1);
  assert.notEqual(a.image.sha256, b.image.sha256);
  assert.equal(a.image.contentBase64, png[0]);
  assert.equal(b.image.contentBase64, png[1]);
  await figure(0, 2);
  assert.equal((await prepare(0)).image.contentBase64, png[2]);
  const unchanged = await prepare(1);
  assert.deepEqual(unchanged.image, b.image);
  assert.ok(unchanged.xml.includes(b.image.sha256));
});

test('local JATS validator uses the actual pinned DTD and binds exact XML bytes', async () => {
  const { xml } = renderJatsArticle(createVersionedTestManuscript());
  const source = Buffer.from(xml, 'utf8');
  const valid = JSON.parse((await executeWorkstationJatsValidation(source)).toString('utf8'));
  assert.equal(valid.valid, true);
  assert.equal(valid.engine, 'libxml2-wasm@0.7.2');
  assert.equal(valid.schemaPackage, '@jats4r/dtds@0.0.10');
  assert.equal(valid.xmlSha256, createHash('sha256').update(source).digest('hex'));
  const invalidXml = Buffer.from('<!DOCTYPE article [<!ENTITY x SYSTEM "file:///etc/passwd">]><article>&x;</article>');
  const invalid = JSON.parse((await executeWorkstationJatsValidation(invalidXml)).toString('utf8'));
  assert.equal(invalid.valid, false);
  assert.equal(invalid.diagnostics[0]?.code, 'unsafe-xml');
  assert.equal(invalid.xmlSha256, createHash('sha256').update(invalidXml).digest('hex'));
  await assert.rejects(executeWorkstationJatsValidation(Buffer.from([0xff])));
});

const testPng = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64',
));
const image = { kind: 'image' as const, mediaType: 'image/png', fileName: 'figure.png', alt: 'Sample', caption: 'Example' };

for (const depth of [0, 1, 2]) test(`JATS packages verified media at section depth ${depth}, including nested inline blocks`, async () => {
  const manuscript = createVersionedTestManuscript();
  const asset = await createAssetMetadata(testPng, { id: 'fig-one', ...image, role: 'figure' });
  manuscript.assets = [asset];
  await putAssetPayload(manuscript.id, asset.id, testPng);
  let section = manuscript.sections[0]!;
  for (let i = 0; i < depth; i++) {
    section.children = [{ id: 'nested-' + i, title: 'Nested', blocks: [] }];
    section = section.children[0]!;
  }
  const figure = { type: 'image', content: '', visual: { ...image, assetId: asset.id, src: '' } };
  const src = 'data:image/png;base64,' + Buffer.from(testPng).toString('base64');
  section.blocks.push({ ...figure, id: 'fig-a' }, { ...figure, id: 'fig-b', children: [
    { ...figure, id: 'fig-c', visual: { ...image, src } },
  ] });
  const original = structuredClone(manuscript);
  const pkg = await buildJatsPackage(manuscript);
  assert.deepEqual(manuscript, original);
  assert.equal(pkg.validForExport, true, JSON.stringify(pkg.diagnostics));
  assert.equal(pkg.mediaType, 'application/zip');
  assert.doesNotMatch(pkg.xml, /data:image/);
  const refs = [...pkg.xml.matchAll(/<graphic xlink:href="([^"]+)"/g)].map(match => match[1]);
  assert.equal(refs.length, 3);
  assert.deepEqual(refs.slice(0, 2), [assetPath(asset), assetPath(asset)]);
  assert.notEqual(refs[2], refs[0]);
  const zip = await createRequire(new URL('../server/package.json', import.meta.url))('jszip')
    .loadAsync(await pkg.blob.arrayBuffer(), { checkCRC32: true });
  assert.equal(Object.keys(zip.files).length, 3);
  for (const path of new Set(refs)) assert.deepEqual(await zip.file(path).async('uint8array'), testPng);
  assert.equal(await zip.file(/\.jats\.xml$/)[0].async('string'), pkg.xml);
  const dtd = await validateJats14ArticleAuthoring(pkg.xml);
  assert.equal(evaluateJatsPublicationRelease(pkg.render, dtd, validateJats4rProfile(pkg.xml)).releasable, true);
});

test('moving an illustrated paragraph across three section levels preserves word count and JATS media', async () => {
  const manuscript = createVersionedTestManuscript();
  const field = createComputedField({ kind: 'word-count', label: 'Words' });
  const asset = await createAssetMetadata(testPng, { id: 'moving-image', ...image, role: 'figure' });
  manuscript.assets = [asset];
  await putAssetPayload(manuscript.id, asset.id, testPng);
  const root = manuscript.sections[0]!;
  root.children = [{ id: 'middle', title: 'Middle', blocks: [], children: [
    { id: 'inner', title: 'Inner', blocks: [] },
  ] }];
  const expected = String(Number(resolveComputedField(manuscript, field)) + 4);
  const paragraph = {
    id: 'illustrated', type: 'paragraph', content: 'Four words with illustration',
    children: [{ id: 'illustration', type: 'image', content: '', visual: { ...image, src: '', assetId: asset.id } }],
  };
  const middle = root.children[0]!;
  for (const section of [root, middle, middle.children![0]!]) {
    section.blocks.push(paragraph);
    assert.equal(resolveComputedField(manuscript, field), expected, section.id);
    const pkg = await buildJatsPackage(manuscript);
    assert.equal(pkg.validForExport, true, JSON.stringify(pkg.diagnostics));
    const zip = await createRequire(new URL('../server/package.json', import.meta.url))('jszip')
      .loadAsync(await pkg.blob.arrayBuffer(), { checkCRC32: true });
    assert.deepEqual(Object.keys(zip.files).filter(path => !path.endsWith('.jats.xml')), [assetPath(asset)]);
    assert.deepEqual(await zip.file(assetPath(asset)).async('uint8array'), testPng);
    section.blocks.pop();
  }
});

test('missing, corrupt or ambiguous local media block JATS release even with valid XML', async () => {
  for (const fault of ['missing', 'corrupt', 'duplicate', 'local-path', 'empty']) {
    const manuscript = createVersionedTestManuscript();
    const asset = await createAssetMetadata(testPng, { id: 'figure-' + fault, ...image, role: 'figure' });
    manuscript.assets = fault === 'duplicate' ? [asset, { ...asset }] : [asset];
    if (fault !== 'missing') await putAssetPayload(manuscript.id, asset.id, fault === 'corrupt' ? testPng.slice().reverse() : testPng);
    const visual = fault === 'local-path' || fault === 'empty'
      ? { ...image, src: fault === 'empty' ? '' : 'media/images/absent.png' }
      : { ...image, src: '', assetId: asset.id };
    manuscript.sections[0]!.children = [{ id: 'sub', title: 'Sub', blocks: [{ id: 'pic', type: 'image', content: '', visual }] }];
    const pkg = await buildJatsPackage(manuscript);
    assert.equal(pkg.validForExport, false, fault);
    assert.equal(pkg.blob.size, 0, fault);
    const dtd = await validateJats14ArticleAuthoring(pkg.xml);
    assert.equal(evaluateJatsPublicationRelease(pkg.render, dtd, validateJats4rProfile(pkg.xml)).releasable, false, fault);
  }
});

test('two distinct JATS assets cannot overwrite the same archive path', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.assets = [];
  for (const [id, fileName] of [['fig-1', 'figure.png'], ['fig', '1-figure.png']]) {
    const asset = await createAssetMetadata(testPng, { id, fileName, mediaType: 'image/png', role: 'figure' });
    manuscript.assets.push(asset);
    await putAssetPayload(manuscript.id, asset.id, testPng);
    manuscript.sections[0]!.blocks.push({ id: 'block-' + id, type: 'image', content: '',
      visual: { ...image, fileName, assetId: asset.id, src: '' } });
  }
  assert.equal(assetPath(manuscript.assets[0]!), assetPath(manuscript.assets[1]!));
  const pkg = await buildJatsPackage(manuscript);
  assert.equal(pkg.validForExport, false);
  assert.ok(pkg.diagnostics.some(item => item.code === 'jats-package-invalid-path'));
});

test('remote JATS images remain external and do not require a ZIP', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.sections[0]!.blocks.push({ id: 'remote', type: 'image', content: '',
    visual: { ...image, src: 'https://example.org/diagram.png' } });
  const pkg = await buildJatsPackage(manuscript);
  assert.equal(pkg.validForExport, true);
  assert.equal(pkg.mediaType, 'application/xml');
  assert.match(pkg.xml, /https:\/\/example\.org\/diagram\.png/);
});

function studyWithNote(kind: 'footnote' | 'endnote' | 'author-note' = 'footnote') {
  const study = createBlankManuscript({ kind: 'study', title: 'The archive', author: {
    displayName: 'Ada Example', givenName: 'Ada', familyName: 'Example', email: 'ada@example.test',
  } });
  const block = study.sections[0].blocks[0];
  const note = createNoteAnnotation({ id: 'one', anchorId: 'ref', targetBlockId: block.id, body: 'MS-291', kind });
  study.annotations.push(note);
  const marker = { type: 'omiNote', attrs: { noteId: note.id, anchorId: note.anchorId, noteType: kind, label: '1' } };
  block.content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'See archive.' }, marker,
  ] }] });
  return { study, block, marker, note };
}

test('standalone notes validate with the pinned DTD, including multiple markers for one definition', async () => {
  for (const kind of ['footnote', 'endnote', 'author-note'] as const) {
    const { study, block, marker } = studyWithNote(kind);
    const doc = JSON.parse(block.content);
    doc.content[0].content.push({ type: 'text', text: ' Again.' }, marker);
    block.content = JSON.stringify(doc);
    const pkg = await buildJatsPackage(study);
    assert.equal(pkg.validForExport, true);
    assert.equal(pkg.xml.match(/<xref ref-type="fn" rid="fn-one">/g)?.length, 2);
    assert.equal(pkg.xml.match(/<fn id="fn-one"/g)?.length, 1);
    assert.doesNotMatch(pkg.xml, /<fn-group|<fn [^>]+><label>/);
    if (kind !== 'footnote') assert.ok(pkg.xml.includes(`fn-type="custom" custom-type="${kind}"`));
    const validation = await validateJats14ArticleAuthoring(pkg.xml);
    assert.equal(validation.valid, true, JSON.stringify(validation.diagnostics));
    const review = evaluateJatsPublicationRelease(pkg.render, validation, validateJats4rProfile(pkg.xml));
    assert.equal(review.releasable, true, JSON.stringify(review.gates));
  }
});

test('one rich note edit survives OMI reopen and reaches HTML, publication print and validated JATS', async () => {
  const previous = useStudioStore.getState();
  try {
    const { study, note } = studyWithNote();
    note.bodyContent = JSON.stringify({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'MS-291', marks: [{ type: 'italic' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Folio 8 & 9', marks: [{ type: 'bold' }] }] },
    ] });
    note.body = 'MS-291\nFolio 8 & 9';
    useStudioStore.getState().loadManuscript(study);
    const { update } = searchNoteText(note, 'MS-291', {}, { occurrenceIndex: 0, replacement: 'MS-491' });
    assert.ok(update);
    assert.equal(stageUpdateNote(note.id, update), true);
    useStudioStore.getState().checkpoint('manual');
    const saved = await buildOmiContainer(useStudioStore.getState().manuscript);
    assert.equal(saved.validForExport, true, JSON.stringify(saved.diagnostics));
    const { manuscript } = await readLocalManuscriptBytes(saved.bytes);
    assert.equal(manuscript.annotations[0].body, 'MS-491\nFolio 8 & 9');
    const pkg = await buildJatsPackage(manuscript);
    const print = await buildSelectedPdfSource(manuscript, resolvePublicationProfile(manuscript), 'print', 'publication');
    for (const output of [renderHtmlArticle(manuscript).html, print, pkg.xml]) {
      assert.match(output, /MS-491/);
      assert.match(output, /Example/);
      assert.doesNotMatch(output, /MS-291|Egyháztörténeti Szemle/);
    }
    assert.match(pkg.xml, /<p><italic>MS-491<\/italic><\/p><p><bold>Folio 8 &amp; 9<\/bold><\/p>/);
    const dtd = await validateJats14ArticleAuthoring(pkg.xml);
    assert.equal(dtd.valid, true, JSON.stringify(dtd.diagnostics));
    assert.equal(evaluateJatsPublicationRelease(pkg.render, dtd, validateJats4rProfile(pkg.xml)).releasable, true);
  } finally { useStudioStore.setState(previous, true); }
});

test('unsupported nested note content still blocks release of otherwise valid XML', async () => {
  const { study, note } = studyWithNote();
  note.bodyContent = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'omiNestedFootnote', content: [{ type: 'text', text: 'Nested' }] },
  ] }] });
  const pkg = await buildJatsPackage(study);
  const dtd = await validateJats14ArticleAuthoring(pkg.xml);
  assert.equal(dtd.valid, true, JSON.stringify(dtd.diagnostics));
  const review = evaluateJatsPublicationRelease(pkg.render, dtd, validateJats4rProfile(pkg.xml));
  assert.equal(review.releasable, false);
  assert.ok(review.blockingDiagnosticCodes.includes('jats-note-rich-text-fallback'));
});

test('the public OMI study reopens and exports matching public HTML and valid JATS with media', async () => {
  const base = new URL('../public/sample/the-four-missing-fares.omi', import.meta.url);
  const source = await readFile(base);
  const { manuscript, isContainer } = await readLocalManuscriptBytes(source);
  assert.ok(isContainer);
  assert.equal(manuscript.locale, 'en');
  assert.equal(manuscript.annotations.length, 2);
  assert.equal(manuscript.bibliographicRecords.length, 2);
  const { html } = await buildStandaloneHtmlExport(manuscript);
  const reader = await readFile(new URL('../sample.html', base), 'utf8');
  assert.equal(await readFile(new URL('the-four-missing-fares.html', base), 'utf8'), html);
  const [article] = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/) ?? [];
  assert.ok(article && reader.includes(article));
  assert.match(article, /<em>MS-491<\/em>/);
  assert.match(article, /<img src="data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(reader, /<(?:script|iframe|form)\b/i);

  const pkg = await buildJatsPackage(manuscript);
  const dtd = await validateJats14ArticleAuthoring(pkg.xml);
  assert.ok(pkg.validForExport && evaluateJatsPublicationRelease(
    pkg.render, dtd, validateJats4rProfile(pkg.xml),
  ).releasable, JSON.stringify(dtd.diagnostics));
  assert.match(pkg.xml, /<table-wrap id="tbl-fares"><caption><title>Table 1<\/title>/);
  assert.match(pkg.xml, /<ref id="ref-record-Ward"><element-citation/);
  assert.match(pkg.xml, /<italic>MS-491<\/italic>/);
  assert.match(pkg.xml, /<mml:mfrac>/);
  assert.equal(await readFile(new URL('the-four-missing-fares.jats.xml', base), 'utf8'), pkg.xml);
  const JSZip = createRequire(new URL('../server/package.json', import.meta.url))('jszip');
  const omi = await JSZip.loadAsync(source, { checkCRC32: true });
  assert.equal(await omi.file('publication/article.jats.xml').async('string'), pkg.xml);
  const zip = await JSZip.loadAsync(await readFile(new URL('the-four-missing-fares.jats.zip', base)), { checkCRC32: true });
  assert.equal(await zip.file('the-four-missing-fares.jats.xml').async('string'), pkg.xml);
  const path = assetPath(manuscript.assets![0]);
  assert.deepEqual(await zip.file(path).async('nodebuffer'), await omi.file(path).async('nodebuffer'));
  assert.deepEqual(await zip.file(path).async('nodebuffer'), await readFile(new URL(path, base)));
});
