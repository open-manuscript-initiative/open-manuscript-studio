import { assertPortableOmiManuscript, parsePortableOmiManuscript, toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { createOjsIssueHandoffFixture } from './fixtures/ojsIssueHandoff.ts';
import { migrateIdentityModel } from '../src/document/migrateIdentityModel.ts';
import { migrateVersioningModel } from '../src/document/migrateVersioningModel.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import { calculateManuscriptStateDigestValue } from '../src/model/stateDigest.ts';
import { validateJats4rProfile } from '../src/services/jats4rProfileValidator.ts';
import { createRunningStudyFields, normalizeRunningShortcodes } from '../src/model/publicationRunningShortcodes.ts';
import { withPrintRunningHeader, clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { appendNewOjsStudies, compareOjsIssue, isSameOjsIssue, refreshOjsPublicationMatter } from '../src/integrations/ojs/reimportOjsIssue.ts';
import { createJournalIssueFromOjsHandoff, OJS_ISSUE_ORIGIN } from '../src/integrations/ojs/importOjsIssue.ts';
import { getDocumentStructureProfile } from '../src/model/documentProfile.ts';
import { createPublicationMatter, getPublicationMatter, PUBLICATION_MATTER_EXTENSION } from '../src/model/publicationMatter.ts';
import { getParentSectionId } from '../src/model/sectionStructure.ts';
import { projectIssueStudyForExport } from '../src/model/issueStudyExport.ts';
import { getIssueStudyCitationMetadata } from '../src/model/issueStudyCitationMetadata.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import { publicationShortcodeValues, resolvePublicationShortcodes, resolvePublicationMatterText } from '../src/model/publicationShortcodes.ts';

test('issue becomes one native journal issue with separate studies and OJS identities', () => {
  const input = createOjsIssueHandoffFixture();
  const result = createJournalIssueFromOjsHandoff(input, 'hu');
  assert.equal(getPublicationMatter(result)?.publicationKind, 'journal-issue');
  assert.equal(getDocumentStructureProfile(result).noteNumberingScope, 'study');
  assert.equal(result.titleMatter?.issn, '1234-5679');
  assert.equal(result.titleMatter?.eissn, '2049-3630');
  const roots = result.sections.filter(section => !getParentSectionId(section));
  assert.deepEqual(roots.map(section => section.title), ['Első tanulmány', 'Recenzió']);
  assert.deepEqual(roots.map(section => section.studyMetadata?.abstract), ['Összefoglaló', 'Összefoglaló']);
  assert.equal(result.contributions.length, 2);
  assert.deepEqual(result.contributions.map(item => item.targetId), roots.map(section => section.id));
  const serialized = JSON.stringify(result.sections);
  assert.match(serialized, /Imported body 7/);
  assert.match(serialized, /Imported body 8/);
  assert.doesNotMatch(serialized, /Forrás: /);
  const origin = result.extensions?.[OJS_ISSUE_ORIGIN] as { sections: Array<{ articles: Array<{ rootSectionId: string; submissionExternalId: string }> }> };
  assert.deepEqual(origin.sections.flatMap(section => section.articles.map(article => article.submissionExternalId)), ['7','8']);
  assert.deepEqual(origin.sections.flatMap(section => section.articles.map(article => article.rootSectionId)), roots.map(section => section.id));
});
test('rejects duplicate submissions and missing sources instead of partial issue', () => {
  const duplicate = createOjsIssueHandoffFixture();
  duplicate.sections[1]!.articles[0] = duplicate.sections[0]!.articles[0]!;
  assert.throws(() => createJournalIssueFromOjsHandoff(duplicate, 'hu'));
  const missing = createOjsIssueHandoffFixture();
  delete missing.sections[1]!.articles[0]!.sourceDocument;
  assert.throws(() => createJournalIssueFromOjsHandoff(missing, 'hu'));
});


test('planned article exports preserve distinct citation identifiers, localized journal and reviewed pages', () => {
  const input = createOjsIssueHandoffFixture();
  input.issue.doi = '10.1234/issue.26.4';
  const first = input.sections[0]!.articles[0]!;
  first.submission = { ...first.submission, externalId: first.submissionExternalId, publicationExternalId: first.publicationExternalId,
    citationMetadata: { doi: 'https://doi.org/10.1234/article.7', pages: '3-8' } };
  const second = input.sections[1]!.articles[0]!;
  second.submission = { ...second.submission, externalId: second.submissionExternalId, publicationExternalId: second.publicationExternalId,
    citationMetadata: { doi: '10.1234/article.8' } };
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  const article = projectIssueStudyForExport(issue, roots[0]!.id, { reviewedPrintedPages: { firstPrintedPage: 101, lastPrintedPage: 118 } });
  const citation = getIssueStudyCitationMetadata(article);
  assert.equal(citation?.articleDoi, '10.1234/article.7');
  assert.equal(citation?.issueDoi, '10.1234/issue.26.4');
  assert.equal(citation?.journalTitle, 'Folyóirat');
  assert.equal(citation?.printIssn, '1234-5679');
  assert.equal(citation?.onlineIssn, '2049-3630');
  assert.equal(citation?.volume, '26');
  assert.equal(citation?.issue, '4');
  assert.equal(citation?.year, '2026');
  assert.equal(citation?.sectionTitle, 'Tanulmányok');
  assert.equal(citation?.pages, '101-118');
  const repeat = projectIssueStudyForExport(issue, roots[0]!.id);
  assert.equal(repeat.id, article.id);
  assert.equal(getIssueStudyCitationMetadata(repeat)?.pages, undefined);
  assert.notEqual(projectIssueStudyForExport(issue, roots[1]!.id).id, article.id);
  const html = renderHtmlArticle(article).html;
  const xml = renderJatsArticle(article).xml;
  assert.ok(html.includes('name="citation_doi" content="10.1234/article.7"'));
  assert.ok(html.includes('name="citation_firstpage" content="101"'));
  assert.ok(html.includes('name="citation_lastpage" content="118"'));
  assert.ok(html.includes('name="omi-issue-doi" content="10.1234/issue.26.4"'));
  assert.ok(!html.includes('name="citation_publication_date"'));
  assert.ok(xml.includes('<meta-name>omi-article-doi</meta-name><meta-value>10.1234/article.7</meta-value>'));
  assert.ok(xml.includes('<meta-name>omi-printed-pages</meta-name><meta-value>101-118</meta-value>'));
  assert.ok(!xml.includes('<pub-date'));
  assert.ok(!html.includes('10.1234/article.8') && !xml.includes('10.1234/article.8'));
});

test('legacy plugin omits article DOI and old imported pagination instead of guessing', () => {
  const input = createOjsIssueHandoffFixture();
  input.issue.doi = '10.1234/issue';
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const root = issue.sections.find(section => !getParentSectionId(section))!;
  const article = projectIssueStudyForExport(issue, root.id);
  const citation = getIssueStudyCitationMetadata(article);
  assert.equal(citation?.issueDoi, '10.1234/issue');
  assert.equal(citation?.articleDoi, undefined);
  assert.equal(citation?.pages, undefined);
  assert.ok(!renderHtmlArticle(article).html.includes('name="citation_doi"'));
  const first = input.sections[0]!.articles[0]!;
  first.submission = { ...first.submission, publicationExternalId: first.publicationExternalId, citationMetadata: { doi: '10.1234/issue' } };
  const invalid = createJournalIssueFromOjsHandoff(input, 'hu');
  const invalidRoot = invalid.sections.find(section => !getParentSectionId(section))!;
  assert.throws(() => projectIssueStudyForExport(invalid, invalidRoot.id), /Article DOI must differ/);
});


test('repeat import detects source changes, additions and removals, preserving local editing and revision identity', () => {
  const original = createOjsIssueHandoffFixture();
  const document = createJournalIssueFromOjsHandoff(original, 'hu');
  const first = document.sections[0]!;
  first.title = 'Helyi szerkesztés';
  const originalSections = structuredClone(document.sections);
  assert.deepEqual(compareOjsIssue(document, original).items.map(item => item.status), ['unchanged', 'unchanged']);
  const changed = createOjsIssueHandoffFixture();
  changed.sections[0]!.articles[0]!.sourceDocument!.paragraphs![0]!.text = 'New OJS version';
  changed.sections[1]!.articles = [];
  const incoming = structuredClone(original.sections[1]!.articles[0]!);
  incoming.submissionExternalId = '9';
  incoming.publicationExternalId = '9';
  incoming.submission!.externalId = '9';
  incoming.submission!.title = { hu: 'Új tanulmány' };
  changed.sections[0]!.articles.push(incoming);
  assert.deepEqual(compareOjsIssue(document, changed).items.map(item => item.status), ['changed', 'new', 'removed']);
  const next = appendNewOjsStudies(document, changed);
  assert.equal(next.id, document.id);
  assert.equal(next.revisionHistory.revisions.length, document.revisionHistory.revisions.length + 1);
  assert.deepEqual(next.sections.slice(0, originalSections.length), originalSections);
  assert.deepEqual(next.sections.filter(item => !getParentSectionId(item)).map(item => item.title), ['Helyi szerkesztés', 'Recenzió', 'Új tanulmány']);
  assert.equal(compareOjsIssue(next, changed).items.find(item => item.id === '9')?.status, 'unchanged');
  assert.equal(appendNewOjsStudies(next, changed), next);
  assert.equal(isSameOjsIssue(next, { ...changed, installation: { installationId: 'another' } }), false);
});
test('removed local study is never silently reinserted', () => {
  const launch = createOjsIssueHandoffFixture();
  const document = createJournalIssueFromOjsHandoff(launch, 'hu');
  document.sections = document.sections.filter(item => item.id !== document.sections[0]!.id);
  assert.equal(compareOjsIssue(document, launch).items[0]?.status, 'locally-removed');
  assert.equal(appendNewOjsStudies(document, launch), document);
});


test('issue HTML displays public authors under the correct study, not at issue level', () => {
  const input = createOjsIssueHandoffFixture();
  input.sections[0]!.articles[0]!.contributors = [{ name: { given: 'Ada', family: 'FirstAuthor' }, email: 'private-ada@example.test' }];
  input.sections[1]!.articles[0]!.contributors = [{ name: { given: 'Bela', family: 'SecondAuthor' } }];
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  assert.equal(issue.contributions.filter(item => item.targetId === issue.id).length, 0);
  const html = renderHtmlArticle(issue).html;
  const first = html.indexOf('data-omi-section-id="' + roots[0]!.id + '"');
  const second = html.indexOf('data-omi-section-id="' + roots[1]!.id + '"');
  assert.ok(first >= 0 && second > first);
  assert.ok(html.indexOf('FirstAuthor', first) < second && html.indexOf('FirstAuthor', first) >= first);
  assert.ok(html.indexOf('SecondAuthor', second) >= second);
  assert.doesNotMatch(html.slice(first, second), /SecondAuthor/);
  assert.doesNotMatch(html, /private-ada@example.test/);
  const article = projectIssueStudyForExport(issue, roots[0]!.id);
  assert.match(renderHtmlArticle(article).html, /FirstAuthor/);
  assert.doesNotMatch(renderHtmlArticle(article).html, /SecondAuthor/);
});

test('publication matter shortcodes expand current issue metadata and public authors without mutating template', () => {
  const input = createOjsIssueHandoffFixture();
  input.context.publicationMatter = { publisher: { hu: 'Kiadó & Társai' }, address: 'Sárospatak', editorialBoard: [{ role: 'Főszerkesztő', members: [{ name: 'Public Editor', email: 'private@example.test' }] }] };
  input.sections[0]!.articles[0]!.contributors = [{ name: { given: 'Ada', family: 'FirstAuthor' }, email: 'private-author@example.test' }];
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '[omi:imprint] / [omi:editorial-board] / [omi:authors]', marks: [{ type: 'bold' }] }] }] });
  const values = publicationShortcodeValues(issue);
  const resolved = resolvePublicationShortcodes(content, values);
  assert.deepEqual(resolved.missing, []);
  assert.match(resolved.content, /Public Editor/);
  assert.match(resolved.content, /FirstAuthor/);
  assert.match(resolved.content, /hardBreak/);
  assert.doesNotMatch(resolved.content, /private@|private-author/);
  const matter = createPublicationMatter(issue);
  const page = matter.pages.find(item => item.kind === 'imprint-page')!;
  page.enabled = true; page.content = content;
  issue.extensions = { ...issue.extensions, [PUBLICATION_MATTER_EXTENSION]: matter };
  const html = renderHtmlArticle(issue).html;
  assert.match(html, /Kiadó &amp; Társai/);
  assert.match(html, /Public Editor/);
  assert.match(page.content, /\[omi:imprint\]/);
  assert.deepEqual(resolvePublicationShortcodes(content.replace('[omi:authors]', '[omi:unknown]'), values).missing, ['unknown']);
});

test('refreshes only OJS imprint and masthead metadata on a previously imported issue', () => {
  const input = createOjsIssueHandoffFixture();
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const incoming = createOjsIssueHandoffFixture();
  incoming.context.publicationMatter = { publisher: 'New publisher' };
  const next = refreshOjsPublicationMatter(issue, incoming);
  assert.equal(publicationShortcodeValues(next).publisher, 'New publisher');
  assert.deepEqual(next.sections, issue.sections);
  assert.deepEqual(next.contributions, issue.contributions);
  assert.equal(next.id, issue.id);
  assert.equal(next.revisionHistory.revisions.length, issue.revisionHistory.revisions.length + 1);
  assert.equal(refreshOjsPublicationMatter(next, incoming), next);
  assert.throws(() => refreshOjsPublicationMatter(next, { ...incoming, installation: { installationId: 'other' } }));
});

test('bilingual title matter resolves locale variants independently of document language', () => {
  const input = createOjsIssueHandoffFixture();
  input.context.name = { hu_HU: 'Folyóirat', en_US: 'Journal' };
  input.context.publicationMatter = { publisher: { hu: 'Kiadó', en: 'Publisher' }, editorialBoard: [{ role: { hu: 'Főszerkesztő', en_US: 'Editor-in-chief' }, members: [{ name: 'Editor Name', affiliation: { hu: 'Egyetem', en: 'University' } }] }] };
  const article = input.sections[0]!.articles[0]!;
  article.submission = { ...article.submission, title: { hu: 'Első tanulmány', en: 'First study' } };
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const rich = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const result = resolvePublicationMatterText(rich('[omi:journal:hu] / [omi:journal:en] / [omi:editorial-board:en_US] / [omi:publisher:de]'), issue);
  const nodes = JSON.parse(result.content).content[0].content;
  assert.equal(nodes.slice(0, 3).map((node: { text?: string }) => node.text ?? '').join(''), 'Folyóirat / Journal');
  assert.match(result.content, /Editor-in-chief/);
  assert.match(result.content, /University/);
  assert.doesNotMatch(result.content, /Főszerkesztő|Egyetem/);
  assert.deepEqual(result.missing, ['publisher:de']);
  assert.match(resolvePublicationMatterText(rich('[omi:journal]'), issue, 'en').content, /Journal/);
  assert.match(resolvePublicationMatterText(rich('[omi:issn:en]'), issue).content, /1234-5679/);
  const matter = createPublicationMatter(issue);
  const page = matter.pages.find(item => item.kind === 'imprint-page')!;
  page.enabled = true; page.content = rich('[omi:editorial-board:hu] / [omi:editorial-board:en]');
  issue.extensions = { ...issue.extensions, [PUBLICATION_MATTER_EXTENSION]: matter };
  const html = renderHtmlArticle(issue).html;
  assert.match(html, /Főszerkesztő/);
  assert.match(html, /Editor-in-chief/);
  assert.match(page.content, /\[omi:editorial-board:en\]/);
});

test('running fields use the current study DOI and real page counter', () => {
  const input = createOjsIssueHandoffFixture();
  input.issue.doi = '10.1234/issue';
  for (const [index, section] of input.sections.entries()) {
    const article = section.articles[0]!;
    article.submission = { ...article.submission, publicationExternalId: article.publicationExternalId, citationMetadata: { doi: '10.1234/article.' + index } };
  }
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  const fields = createRunningStudyFields(issue);
  assert.equal(fields.bySection.get(roots[0]!.id)?.['article-doi'], '10.1234/article.0');
  assert.equal(fields.bySection.get(roots[1]!.id)?.['article-doi'], '10.1234/article.1');
  assert.equal(fields.fallback['article-doi'], '');
  assert.equal(normalizeRunningShortcodes('[omi:page-number]'), '{{pageNumber}}');
  const style = clonePublicationStyleTemplate();
  style.runningHeaders.enabled = true;
  style.runningHeaders.odd.left = '[omi:article-doi]';
  style.runningHeaders.odd.right = '[omi:page-number]';
  const html = withPrintRunningHeader(renderHtmlArticle(issue).html, issue, style);
  assert.match(html, /element\(omi_article_doi, first\)/);
  assert.match(html, /href="https:\/\/doi\.org\/10\.1234\/article\.0"/);
  assert.match(html, /href="https:\/\/doi\.org\/10\.1234\/article\.1"/);
  assert.match(html, /counter\(page\)/);
});

test('planned issue preserves the full opening article title only once when OJS metadata is shorter', () => {
  const input = createOjsIssueHandoffFixture();
  const article = input.sections[0]!.articles[0]!;
  const fullTitle = 'Első tanulmány. Hatástörténeti vizsgálat';
  article.sourceDocument!.paragraphs = [
    { text: fullTitle, headingLevel: 1 },
    { text: 'Imported body 7' },
  ];
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const root = issue.sections.find(section => !getParentSectionId(section))!;
  assert.equal(root.title, fullTitle);
  assert.equal(root.studyMetadata?.title, 'Első tanulmány');
  assert.equal(root.blocks.filter(block => block.type === 'heading').length, 1);
  assert.match(JSON.stringify(root.blocks), /Imported body 7/);
  assert.doesNotMatch(JSON.stringify(issue.sections), /Forrás: /);
  assert.equal(issue.contributions[0]?.targetId, root.id);
});

test('large planned issue preserves article ordering, separate identities and one complete initial revision',()=>{
  const input=createOjsIssueHandoffFixture();
  const original=input.sections[0]!.articles[0]!;
  input.sections[0]!.articles=Array.from({length:40},(_,index)=>{
    const id=String(index+100);
    const article=structuredClone(original);
    article.submissionExternalId=id; article.publicationExternalId=id; article.sequence=index+1;
    article.submission={...article.submission,externalId:id,title:{hu:'Tanulmány '+id}};
    article.sourceDocument={...article.sourceDocument!,fileExternalId:id,paragraphs:[{text:'Unique text '+id}]};
    return article;
  });
  const before=JSON.stringify(input);
  const issue=createJournalIssueFromOjsHandoff(input,'hu');
  const roots=issue.sections.filter(section=>!getParentSectionId(section));
  assert.deepEqual(roots.map(section=>section.title),[...input.sections[0]!.articles.map(article=>'Tanulmány '+article.submissionExternalId),'Recenzió']);
  assert.equal(new Set(roots.map(section=>section.id)).size,41);
  assert.equal(issue.revisionHistory.revisions.length,1);
  assert.deepEqual(compareOjsIssue(issue,input).items.map(item=>item.status),Array(41).fill('unchanged'));
  assert.equal(JSON.stringify(input),before);
});

test('journal EPUB keeps article identities, language variants and verified print starts in the reader spine', async () => {
  const { buildEpubPublicationExport } = await import('../src/services/exportEpub.ts');
  const { preparePublicationArtifact } = await import('../src/services/publicationArtifact.ts');
  const { writeFileSync } = await import('node:fs');
  const { OdtZip } = await import('../src/services/odtZip.ts');
  const { checkScholarlyEpub } = await import('./checkScholarlyEpub.ts');
  const input = createOjsIssueHandoffFixture();
  const first = input.sections[0]!.articles[0]!;
  first.sourceDocument = { kind: 'docx', fileExternalId: '7',
    paragraphs: [{ text: 'Article with a footnote', inline: [{ kind: 'text', text: 'Article with a footnote' }, { kind: 'footnoteReference', footnoteId: '1' }] }],
    footnotes: [{ id: '1', text: 'Scholarly reader note' }] };
  first.submission = { ...first.submission, publicationExternalId: first.publicationExternalId,
    citationMetadata: { doi: '10.1234/first' }, title: { hu: 'Első tanulmány', en: 'First study' },
    abstract: { hu: 'Összefoglaló', de: 'Deutsche Zusammenfassung' } };
  input.context.publicationMatter = { publisher: 'Journal publisher', editorialBoard: [{ role: { hu: 'Szerkesztő' }, members: [{ name: 'Editorial Person' }] }] };
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  const { createAssetMetadata } = await import('../src/model/assets.ts');
  const { putAssetPayload } = await import('../src/services/assetRepository.ts');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64');
  const asset = await createAssetMetadata(png, { id: 'journal-figure', fileName: 'figure.png', mediaType: 'image/png' });
  issue.assets = [asset];
  await putAssetPayload(issue.id, asset.id, png);
  roots[0]!.blocks.push(
    { id: 'reader-table', type: 'table', content: '', visual: { kind: 'table', caption: 'Values', cells: [['Year'], ['2026']], headerRows: 1 } },
    { id: 'reader-figure', type: 'image', content: '', visual: { kind: 'image', assetId: asset.id, src: '', mediaType: 'image/png', alt: 'Journal figure' } },
    { id: 'reader-reference', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'omiCitation', attrs: { citationId: 'reader-citation', anchorId: 'reader-citation-anchor', label: '[1]' } },
    ] }] }) },
  );
  issue.bibliographicRecords = [{ id: 'reader-source', type: 'book', title: 'Journal source', contributors: [], identifiers: [], status: 'provisional' }];
  issue.citations.push({ id: 'reader-citation', target: 'reader-source', anchorId: 'reader-citation-anchor', targetBlockId: 'reader-reference' });
  const ranges = roots.map((root, index) => ({ rootSectionId: root.id, firstPrintedPage: 21 + index * 10, lastPrintedPage: 30 + index * 10 }));
  const whole = await buildEpubPublicationExport(issue, issue.id, ranges);
  const study = projectIssueStudyForExport(issue, roots[0]!.id, { reviewedPrintedPages: ranges[0] });
  const article = await preparePublicationArtifact(study, 'epub', { assetOwnerId: issue.id });
  const xml = (book: Uint8Array, name: string) => new OdtZip(new Uint8Array(book).buffer).text('EPUB/' + name);
  const issueOpf = await xml(whole.bytes, 'package.opf'), articleOpf = await xml(article.bytes, 'package.opf');
  assert.doesNotMatch(issueOpf, /10\.1234\/first/);
  assert.match(issueOpf, /ISSN \(print\) 1234-5679/);
  assert.match(issueOpf, /ISSN \(online\) 2049-3630/);
  assert.match(articleOpf, /https:\/\/doi.org\/10.1234\/first/);
  assert.match(articleOpf, /xml:lang="en">First study/);
  assert.match(articleOpf, /xml:lang="de">Deutsche Zusammenfassung/);
  assert.match(await xml(whole.bytes, 'article.xhtml'), /Editorial Person/);
  assert.match(await xml(whole.bytes, 'article-7.xhtml'), /10\.1234\/first/);
  assert.doesNotMatch(await xml(whole.bytes, 'article-8.xhtml'), /10\.1234\/first/);
  assert.match(await xml(whole.bytes, 'nav.xhtml'), /article-7.xhtml#printed-page-21/);
  const readerArticle = await xml(article.bytes, 'article.xhtml');
  assert.match(readerArticle, /role="doc-pagebreak"/);
  assert.match(readerArticle, /<th[^>]*>Year<\/th>/);
  assert.match(readerArticle, /alt="Journal figure"/);
  assert.match(readerArticle, /role="doc-biblioref"/);
  assert.match(readerArticle, /Journal source/);
  const withoutPages = await buildEpubPublicationExport(issue);
  assert.doesNotMatch(await xml(withoutPages.bytes, 'nav.xhtml'), /page-list/);
  checkScholarlyEpub(article.bytes);
  checkScholarlyEpub(whole.bytes);
  if (process.env.PKP_EPUB_FIXTURE) {
    writeFileSync(process.env.PKP_EPUB_FIXTURE + '.epub', whole.bytes);
    writeFileSync(process.env.PKP_EPUB_FIXTURE, JSON.stringify({
      manuscriptId: study.id, format: article.format, mediaType: article.mediaType, fileName: article.fileName,
      build: article.build, artifactBase64: article.artifactBase64,
    }));
  }
});

test('the common OJS template and a journal copy render the linked issue across cover, imprint and running headers', async () => {
  const { OJS_ISSUE_TEMPLATE_ID, suggestOjsIssueTemplate } = await import('../src/model/ojsIssuePublication.ts');
  const { builtinPublicationTemplates, prepareTemplatedPublication, capturePublicationTemplate } = await import('../src/services/publicationTemplates.ts');
  const { clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
  const launch = createOjsIssueHandoffFixture();
  launch.issue.identification = { hu: 'XXVI. évfolyam, 4. szám', en: 'Volume 26, number 4' };
  launch.issue.title = { hu: 'Tematikus szám', en: 'Special issue' };
  launch.issue.doi = '10.1234/issue-4';
  const imported = createJournalIssueFromOjsHandoff(launch, 'hu');
  const standard = suggestOjsIssueTemplate(imported, builtinPublicationTemplates())!;
  assert.equal(standard.id, OJS_ISSUE_TEMPLATE_ID);
  const manuscript = { ...imported, ...await prepareTemplatedPublication(imported, standard) };
  const page = (kind: string) => getPublicationMatter(manuscript)!.pages.find(item => item.kind === kind)!;
  assert.match(page('front-cover').content, /\[omi:journal\]/);
  assert.match(renderHtmlArticle(manuscript).html, /XXVI\. évfolyam, 4\. szám/);
  const imprint = resolvePublicationMatterText(page('imprint-page').content, manuscript);
  assert.match(imprint.content, /"href":"https:\/\/doi\.org\/10\.1234\/issue-4"/);
  assert.match(renderHtmlArticle(manuscript).html, /DOI <a href="https:\/\/doi\.org\/10\.1234\/issue-4"[^>]*>10\.1234\/issue-4<\/a>/);
  const localIdentity = clonePublicationPublisherTemplate();
  Object.assign(localIdentity.issue, { volume: 'stale', number: 'stale', year: '1997' });
  const style = standard.profile.publicationStyle!;
  const header = withPrintRunningHeader('<head></head>', manuscript, style, localIdentity);
  // Section UUIDs in CSS selectors can contain "1997". Check the running text instead.
  const runningText = (header.match(/\b(?:content|string-set):[^;}]+/g) ?? []).join('\n');
  assert.match(runningText, /Folyóirat 26\/4 \(2026\)/);
  assert.doesNotMatch(runningText, /stale|1997/);
  assert.equal(localIdentity.issue.year, '1997');

  const template = await capturePublicationTemplate(manuscript, style, 'House layout', 'Folyóirat');
  assert.equal(template.defaults.doi, undefined);
  assert.equal(template.defaults.publicationYear, undefined);
  assert.equal(template.textDefaults?.title, undefined);
  assert.equal(suggestOjsIssueTemplate(imported, [standard, template])?.id, template.id);
  const nextLaunch = createOjsIssueHandoffFixture();
  Object.assign(nextLaunch.issue, { externalId: '42', number: '1–2', year: 2027 });
  const next = createJournalIssueFromOjsHandoff(nextLaunch, 'hu');
  const applied = { ...next, ...await prepareTemplatedPublication(next, template) };
  assert.match(renderHtmlArticle(applied).html, /26 \/ 1–2 \/ 2027/);
  assert.doesNotMatch(renderHtmlArticle(applied).html, /10.1234\/issue-4|XXVI\. évfolyam/);

  const changed = structuredClone(launch);
  Object.assign(changed.issue, { number: 5, year: 2027, identification: { hu: 'XXVI. évfolyam, 5. szám' } });
  const refreshed = refreshOjsPublicationMatter(manuscript, changed);
  assert.deepEqual(getPublicationMatter(refreshed), getPublicationMatter(manuscript));
  assert.deepEqual(refreshed.sections, manuscript.sections);
  assert.equal(refreshed.titleMatter?.publicationYear, '2027');
  assert.match(renderHtmlArticle(refreshed).html, /XXVI\. évfolyam, 5\. szám/);
  assert.equal(compareOjsIssue(refreshed, changed).issueMetadataChanged, false);
  assert.equal(refreshOjsPublicationMatter(refreshed, changed), refreshed);
  assert.equal(refreshOjsPublicationMatter({ ...manuscript, title: 'Edited title' }, changed).title, 'Edited title');
  assert.equal(publicationShortcodeValues(refreshed, 'en')['issue-title'], 'Special issue');
});

test('whole issue and per-article HTML expose independently readable text at their original destinations', async () => {
  const { prepareFullIssueHtml } = await import('../src/app/ojsIssuePdfReturn.ts');
  const { verifyIssuePdfResponse } = await import('../server/src/contracts/ojsIssuePdfContract.ts');
  const { listOjsIssueTransferTargets } = await import('../src/model/ojsIssueTransferTargets.ts');
  const { prepareIssueStudyPublication } = await import('../src/services/issueStudyPublication.ts');
  const { clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
  const { extractManuscriptState, createInitialVersioningEnvelope } = await import('../src/model/versioning.ts');
  const state = extractManuscriptState(createJournalIssueFromOjsHandoff(createOjsIssueHandoffFixture(), 'hu'));
  const { createPublicationMatterFrame } = await import('../src/model/publicationMatterFrames.ts');
  const matter = getPublicationMatter(state)!;
  const titlePage = matter.pages.find(page => page.kind === 'title-page')!;
  const frame = createPublicationMatterFrame('text', 105, 50);
  frame.content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Szerkesztőségi próba' }] }] });
  titlePage.enabled = true;
  titlePage.frames = [frame];
  state.extensions![PUBLICATION_MATTER_EXTENSION] = matter;
  const source = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Issue with title page', timestamp: state.updatedAt, completeness: 'complete' }) };
  const targets = listOjsIssueTransferTargets(source);
  const layout = { style: clonePublicationStyleTemplate(), identity: clonePublicationPublisherTemplate() };
  const full = await prepareFullIssueHtml(source, layout, targets[0]!, 'hu', async input => {
    assert.equal(input.issueId, 41);
    assert.equal('submissionId' in input, false);
    const target = { ...input, protocol: 'omi-issue-html/1', published: false };
    if (input.action === 'inspect') {
      const result = { ...target, state: 'f'.repeat(64) };
      assert.throws(() => verifyIssuePdfResponse(input, result, 'pdf'));
      return verifyIssuePdfResponse(input, result, 'html');
    }
    const html = Buffer.from(input.artifactBase64, 'base64').toString('utf8');
    assert.match(html, /<html lang="hu"/);
    assert.match(html, /Első tanulmány/);
    assert.match(html, /Szerkesztőségi próba/);
    assert.doesNotMatch(html, /<svg\b/);
    assert.match(html, /Imported body 7/);
    assert.match(html, /Imported body 8/);
    assert.equal(input.build.output.format, 'html');
    if (process.env.PKP_HTML_FIXTURE) (await import('node:fs')).writeFileSync(process.env.PKP_HTML_FIXTURE + '/issue.html', html);
    return verifyIssuePdfResponse(input, { ...target, issueFileId: 31, issueGalleyId: 32, buildId: input.build.id,
      sha256: input.build.output.digest.value }, 'html');
  });
  assert.equal((await full.transfer()).issueGalleyId, 32);
  for (const target of targets) {
    const { artifacts } = await prepareIssueStudyPublication(source, target.rootSectionId, ['html']);
    const html = artifacts[0]!.previewText!;
    assert.match(html, /<html lang="hu"/);
    assert.ok(html.includes('Imported body ' + target.submissionId));
    assert.ok(!html.includes('Imported body ' + (target.submissionId === 7 ? 8 : 7)));
    if (process.env.PKP_HTML_FIXTURE) (await import('node:fs')).writeFileSync(process.env.PKP_HTML_FIXTURE + '/article-' + target.submissionId + '.html', html);
  }
});

test('each OJS issue article exports its own full text and passes the JATS4R profile', () => {
  const issue = createJournalIssueFromOjsHandoff(createOjsIssueHandoffFixture(), 'hu');
  const roots = issue.sections.filter(section => !getParentSectionId(section));
  assert.equal(roots.length, 2);
  for (const [index, root] of roots.entries()) {
    const article = projectIssueStudyForExport(issue, root.id);
    const rendered = renderJatsArticle(article);
    assert.equal(rendered.validForExport, true, JSON.stringify(rendered.diagnostics));
    assert.ok(rendered.xml.includes('<article-title>' + root.title + '</article-title>'));
    assert.ok(rendered.xml.includes('Imported body ' + (index + 7)));
    assert.ok(!rendered.xml.includes('Imported body ' + (8 - index)));
    assert.match(rendered.xml, /xml:lang="hu"/);
    const profile = validateJats4rProfile(rendered.xml);
    assert.equal(profile.valid, true, JSON.stringify(profile.diagnostics));
  }
});

test('DOI links preserve reserved suffix characters and never use the issue DOI for an unassigned article', async () => {
  const { publicationDoiUrl } = await import('../src/model/publicationDoi.ts');
  const { createManuscriptFromOjsLaunch } = await import('../src/integrations/ojs/importOjsLaunchLocalized.ts');
  const launch = createOjsIssueHandoffFixture();
  launch.issue.doi = '10.1234/issue';
  const first = launch.sections[0]!.articles[0]!;
  first.submission = { ...first.submission, publicationExternalId: first.publicationExternalId, citationMetadata: { doi: 'https://doi.org/10.1234/A%23B%3FC' } };
  const expected = 'https://doi.org/10.1234/A%23B%3FC';
  for (const value of ['doi:10.1234/A#B?C', expected]) assert.equal(publicationDoiUrl(value), expected);
  for (const value of ['https://example.org/a', '10.1234/../other', 'javascript:example', '']) assert.equal(publicationDoiUrl(value), undefined);
  const direct = createManuscriptFromOjsLaunch({ ...launch, submission: first.submission, sourceDocument: first.sourceDocument })!;
  assert.ok(renderHtmlArticle(direct).html.includes('href="' + expected + '"'));
  const issue = createJournalIssueFromOjsHandoff(launch, 'hu');
  const roots = issue.sections.filter(section => section.studyMetadata);
  const web = renderHtmlArticle(issue).html;
  assert.ok(web.includes('href="' + expected + '"'));
  assert.ok(web.includes('href="https://doi.org/10.1234/issue"'));
  const empty = projectIssueStudyForExport(issue, roots[1]!.id);
  assert.doesNotMatch(renderHtmlArticle(empty).html, /href="https:\/\/doi\.org\//);
});

test('planned OJS issue remains identical to its committed snapshot after workspace normalization', () => {
  const input = createOjsIssueHandoffFixture();
  const issue = createJournalIssueFromOjsHandoff(input, 'hu');
  const loaded = migrateVersioningModel(migrateIdentityModel(issue));
  const head = issue.revisionHistory.revisions.find(revision => revision.id === issue.headRevisionId)!;
  assert.equal(loaded.headRevisionId, issue.headRevisionId);
  assert.equal(loaded.revisionHistory.revisions.length, 1);
  assert.equal(calculateManuscriptStateDigestValue(extractManuscriptState(issue)),
    calculateManuscriptStateDigestValue(head.snapshot.state));
  assert.equal(calculateManuscriptStateDigestValue(extractManuscriptState(loaded)),
    calculateManuscriptStateDigestValue(head.snapshot.state));
  assert.deepEqual(loaded.contributions, issue.contributions);
  assert.deepEqual(loaded.sections, issue.sections);
});

test('unplaced Word threads with identical source IDs stay distinct across OJS articles', async () => {
  const { publicPublicationManuscript } = await import('../src/model/publicationAnnotations.ts');
  const launch = createOjsIssueHandoffFixture();
  const articles = launch.sections.flatMap(section => section.articles);
  assert.ok(articles.length >= 2);
  for (const article of articles) {
    const review = { id: 'word-1', body: 'Private review ' + article.submissionExternalId,
      paragraphText: 'Deleted text', targetText: 'Deleted', status: 'open' as const };
    Object.assign(article.sourceDocument, {
      reviewAnnotations: [review, { ...review, id: 'word-2', body: 'Follow-up', replyToCommentId: review.id }],
    });
  }
  const issue = createJournalIssueFromOjsHandoff(launch, 'hu');
  const pending = issue.proofing!.pendingComments!;
  assert.equal(pending.length, articles.length * 2);
  assert.equal(new Set(pending.map(note => note.id)).size, pending.length);
  for (let i = 0; i < pending.length; i += 2) {
    assert.equal(pending[i + 1]!.replyToCommentId, pending[i]!.id);
    assert.equal(pending[i]!.visibility, 'editor_only');
  }
  assert.equal(publicPublicationManuscript(issue).proofing?.pendingComments, undefined);
  assert.equal(issue.proofing!.pendingComments!.length, pending.length);
  const portable = toPortableOmiManuscript(issue);
  assert.deepEqual(parsePortableOmiManuscript(portable).proofing?.pendingComments, pending);
  const packaged = await buildOmiContainer(issue);
  assert.equal(packaged.validForExport, true, JSON.stringify(packaged.diagnostics));
  const reopened = await inspectOmiContainer(packaged.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(reopened.manuscript?.proofing?.pendingComments, pending);
  assert.deepEqual(reopened.manuscript?.revisionHistory.revisions[0]?.snapshot.state.proofing?.pendingComments, pending);
  assert.doesNotMatch(renderHtmlArticle(issue).html, /Private review|Follow-up/);
  assert.doesNotMatch(renderJatsArticle(issue).xml, /Private review|Follow-up/);
  for (const bad of [null, {}, [{ ...pending[0], body: {} }],
    [{ ...pending[0], targetBlockId: issue.sections[0]!.blocks[0]?.id ?? 'not-live' }],
    [{ ...pending[0], visibility: 'public' }], [pending[0], pending[0]]]) {
    const altered = structuredClone(portable);
    Object.assign(altered.proofing!, { pendingComments: bad });
    assert.throws(() => assertPortableOmiManuscript(altered), /proofing\/pendingComments/);
    const historical = structuredClone(portable);
    Object.assign(historical.revisionHistory.revisions[0]!.snapshot.state.proofing!, { pendingComments: bad });
    assert.throws(() => assertPortableOmiManuscript(historical), /proofing\/pendingComments/);
  }
});
