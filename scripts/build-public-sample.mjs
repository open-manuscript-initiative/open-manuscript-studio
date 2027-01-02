// Run from the repository root with the Studio server and local PDF renderer installed:
// node --experimental-transform-types --import ./tests/register-ts-extension-loader.mjs scripts/build-public-sample.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { validateJats14ArticleAuthoring } from '../server/src/services/jatsValidator.ts';
import { renderVivliostylePdfLocally } from '../server/src/services/vivliostylePdfRenderer.ts';
import { assetPath } from '../src/model/assets.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { getAssetPayload } from '../src/services/assetRepository.ts';
import { buildJatsPackage } from '../src/services/exportJatsPackage.ts';
import { buildSelectedPdfSource } from '../src/services/exportPdf.ts';
import { buildStandaloneHtmlExport } from '../src/services/exportStandaloneHtml.ts';
import { validateJats4rProfile } from '../src/services/jats4rProfileValidator.ts';
import { evaluateJatsPublicationRelease } from '../src/services/jatsReleaseGate.ts';
import { readLocalManuscriptBytes } from '../src/services/localManuscriptImport.ts';

// Only this fictional, publicly distributable source belongs in the static site.
const base = 'public/sample/the-four-missing-fares';
const { manuscript } = await readLocalManuscriptBytes(await readFile(base + '.omi'));
assert.equal(manuscript.title, 'The Four Missing Fares');
assert.equal(manuscript.locale, 'en');
assert.equal(manuscript.assets.length, 1);
const [figure] = manuscript.assets;
assert.equal(assetPath(figure), 'media/images/bellwater-crossings.svg');
const svg = await getAssetPayload(manuscript.id, figure.id);
assert.ok(svg);

const jats = await buildJatsPackage(manuscript);
const dtd = await validateJats14ArticleAuthoring(jats.xml);
const gate = evaluateJatsPublicationRelease(jats.render, dtd, validateJats4rProfile(jats.xml));
assert.ok(jats.validForExport && gate.releasable, JSON.stringify({ gate, dtd, diagnostics: jats.diagnostics }));
assert.equal(jats.mediaType, 'application/zip');

const { html } = await buildStandaloneHtmlExport(manuscript);
const articlePattern = /<article\b[^>]*>[\s\S]*?<\/article>/;
const [article] = html.match(articlePattern) ?? [];
assert.ok(article?.includes('id="note-note-1"'));
const page = await readFile('public/sample.html', 'utf8');
assert.ok(articlePattern.test(page));

const printSource = await buildSelectedPdfSource(manuscript, resolvePublicationProfile(manuscript), 'print', 'publication');
const css = await readFile('scripts/public-sample-print.css', 'utf8');
const pdf = await renderVivliostylePdfLocally(printSource.replace('</head>', () => '<style>' + css + '</style></head>'));

await mkdir('public/sample/media/images', { recursive: true });
await writeFile('public/sample/' + assetPath(figure), svg);
await writeFile(base + '.jats.xml', jats.xml);
await writeFile(base + '.jats.zip', new Uint8Array(await jats.blob.arrayBuffer()));
await writeFile(base + '.html', html);
await writeFile(base + '.pdf', pdf.bytes);
await writeFile('public/sample.html', page.replace(articlePattern, () => article));
