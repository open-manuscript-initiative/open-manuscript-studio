import assert from 'node:assert/strict';
import test from 'node:test';
import { projectIssueStudyForExport } from '../src/model/issueStudyExport.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';

import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { createContribution, createPersonAgent } from '../src/model/identity.ts';
import { mergeOmiDocumentAsStudy, createOmiStudyImportBatch } from '../src/model/studyImport.ts';
import { getParentSectionId } from '../src/model/sectionStructure.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';

test('imports one complete OMI document as one independently editable study', () => {
  const timestamp = '2026-09-02T08:00:00.000Z';
  const volume = extractManuscriptState(createBlankManuscript({
    kind: 'volume',
    volumeKind: 'edited-volume',
    title: 'Destination volume',
  }));
  volume.titleMatter = { publisherName: 'Destination Press' };
  volume.sections = [{
    id: 'collision-id',
    title: 'Existing study',
    blocks: [{ id: 'existing-block', type: 'paragraph', content: 'Existing' }],
  }];

  const source = extractManuscriptState(createBlankManuscript({
    kind: 'study',
    title: 'Imported study',
    locale: 'hu',
  }));
  source.id = 'source-manuscript';
  source.titleMatter = { publisherName: 'Source Press' };
  source.sections = [{
    id: 'collision-id',
    title: 'Opening section',
    blocks: [{
      id: 'source-block',
      type: 'paragraph',
      content: JSON.stringify({
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{
            type: 'omiCitation',
            attrs: {
              citationId: 'source-citation',
              anchorId: 'source-anchor',
              label: 'Example',
            },
          }],
        }],
      }),
    }],
  }];
  const agent = createPersonAgent(
    { givenName: 'Ada', familyName: 'Author' },
    'source-agent',
    timestamp,
  );
  source.agents = [agent];
  source.contributions = [createContribution(
    agent.id,
    source.id,
    ['author'],
    1,
    'source-contribution',
    timestamp,
  )];
  source.bibliographicRecords = [{
    id: 'source-record',
    type: 'book',
    title: 'Imported reference',
    contributors: [],
    identifiers: [],
    status: 'resolved',
  }];
  source.citations = [{
    id: 'source-citation',
    target: 'source-record',
    anchorId: 'source-anchor',
    targetBlockId: 'source-block',
  }];

  let sequence = 0;
  const result = mergeOmiDocumentAsStudy(volume, source, {
    sourceFileName: 'imported.omi',
    importedAt: timestamp,
    createId: () => sequence++ === 0 ? 'collision-id' : `imported-${sequence}`,
  });

  assert.equal(result.state.title, 'Destination volume');
  assert.deepEqual(result.state.titleMatter, { publisherName: 'Destination Press' });
  assert.equal(result.importedSections[0]?.title, 'Imported study');
  assert.notEqual(result.rootSectionId, 'collision-id');
  assert.equal(
    getParentSectionId(result.importedSections[1]!),
    result.rootSectionId,
  );

  const mappedAgentId = result.idMap.get('source-agent');
  const mappedContributionId = result.idMap.get('source-contribution');
  const mappedRecordId = result.idMap.get('source-record');
  const mappedCitationId = result.idMap.get('source-citation');
  const mappedAnchorId = result.idMap.get('source-anchor');
  const mappedBlockId = result.idMap.get('source-block');
  assert.ok(mappedAgentId);
  assert.ok(mappedContributionId);
  assert.ok(mappedRecordId);
  assert.ok(mappedCitationId);
  assert.ok(mappedAnchorId);
  assert.ok(mappedBlockId);

  const contribution = result.state.contributions.find(
    (item) => item.id === mappedContributionId,
  );
  assert.equal(contribution?.agentId, mappedAgentId);
  assert.equal(contribution?.targetId, result.rootSectionId);

  const citation = result.state.citations.find((item) => item.id === mappedCitationId);
  assert.equal(citation?.target, mappedRecordId);
  assert.equal(citation?.anchorId, mappedAnchorId);
  assert.equal(citation?.targetBlockId, mappedBlockId);

  const importedContent = result.importedSections[1]?.blocks[0]?.content ?? '';
  assert.match(importedContent, new RegExp(mappedCitationId));
  assert.match(importedContent, new RegExp(mappedAnchorId));
  assert.doesNotMatch(importedContent, /source-citation|source-anchor/);
});


test('independent study export retains edited content and own public author, excludes other studies and private notes', () => {
  const volume = createBlankManuscript({ kind: 'volume', publicationKind: 'journal-issue', title: 'Issue' });
  const source = (title: string, name: string, body: string) => {
    const study = createBlankManuscript({ kind: 'study', title, locale: 'hu', author: { displayName: name, givenName: name, email: '' } });
    study.abstract = 'Abstract ' + name;
    study.keywords = ['history'];
    study.sections = [{ id: crypto.randomUUID(), title: 'Body', blocks: [{ id: crypto.randomUUID(), type: 'paragraph', content: body }] }];
    study.bibliographicRecords = [{ id: crypto.randomUUID(), type: 'book', title: 'Reference ' + name, contributors: [], identifiers: [], status: 'resolved' }];
    study.bibliographyAdditionalRecordIds = [study.bibliographicRecords[0]!.id];
    study.contributions = study.contributions.map(item => ({ ...item, targetId: study.id }));
    return extractManuscriptState(study);
  };
  const a = mergeOmiDocumentAsStudy(extractManuscriptState(volume), source('First article', 'Ada', 'First article text'));
  const b = mergeOmiDocumentAsStudy(a.state, source('Second article', 'Bela', 'Second article text'));
  const issue = { ...volume, ...b.state };
  const body = issue.sections.find(section => section.id === a.importedSections[1]!.id)!.blocks[0]!;
  body.content = 'Corrected first article text';
  issue.annotations.push({ id: 'private', type: 'comment', targetBlockId: body.id, body: 'SECRET editorial comment', renderingHint: 'margin', visibility: 'editor_only' });
  const before = JSON.stringify(issue);
  const projected = projectIssueStudyForExport(issue, a.rootSectionId);
  assert.equal(projected.title, 'First article');
  assert.equal(projected.abstract, 'Abstract Ada');
  assert.deepEqual(projected.bibliographicRecords?.map(record => record.title), ['Reference Ada']);
  assert.equal(projected.contributions[0]?.targetId, projected.id);
  assert.equal(projected.agents.length, 1);
  assert.equal(projected.annotations.length, 0);
  assert.equal(JSON.stringify(issue), before);
  const html = renderHtmlArticle(projected).html;
  const xml = renderJatsArticle(projected).xml;
  for (const output of [html, xml]) {
    assert.match(output, /Corrected first article text/);
    assert.match(output, /Ada/);
    assert.doesNotMatch(output, /Second article|Bela|SECRET editorial comment/);
  }
  issue.crossReferences = [{ id: 'cross', anchorId: 'cross-anchor', sourceBlockId: body.id, targetId: b.rootSectionId, targetKind: 'section', displayStyle: 'title' }];
  assert.throws(() => projectIssueStudyForExport(issue, a.rootSectionId), /cross-study reference/);
});

test('editorial assembly reuses opening title and preserves formatted content and identities', () => {
  const volume = extractManuscriptState(createBlankManuscript({ kind: 'volume', title: 'Issue' }));
  const source = extractManuscriptState(createBlankManuscript({ kind: 'study', title: 'A tanulmány címe' }));
  const fullTitle = 'A tanulmány címe. Hatástörténeti vizsgálat';
  source.sections = [
    { id: 'opening', title: fullTitle, blocks: [
      { id: 'original-title', type: 'heading', content: JSON.stringify({ type: 'doc', content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: fullTitle, marks: [{ type: 'italic' }] }] },
      ] }) },
      { id: 'body', type: 'paragraph', content: 'Original body' },
    ] },
    { id: 'child', title: 'Bevezetés', blocks: [{ id: 'child-body', type: 'paragraph', content: 'More body' }] },
  ];
  const result = mergeOmiDocumentAsStudy(volume, source);
  const root = result.importedSections[0]!;
  assert.equal(root.title, fullTitle);
  assert.equal(root.studyMetadata?.title, source.title);
  assert.equal(result.importedSections.length, 2);
  assert.equal(result.idMap.get('opening'), root.id);
  assert.equal(result.idMap.get(source.id), root.id);
  assert.equal(root.blocks[0]?.id, result.idMap.get('original-title'));
  assert.match(root.blocks[0]!.content, /italic/);
  assert.equal(root.blocks[1]?.content, 'Original body');
  assert.equal(getParentSectionId(result.importedSections[1]!), root.id);
  assert.equal(result.importedSections.flatMap(section => section.blocks).filter(block => block.content.includes(fullTitle)).length, 1);
});

test('editorial assembly recognizes a formatted opening title paragraph but not ordinary prose', () => {
  const volume = extractManuscriptState(createBlankManuscript({ kind: 'volume', title: 'Issue' }));
  const source = extractManuscriptState(createBlankManuscript({ kind: 'study', title: 'Research title' }));
  const fullTitle = 'Research title. A historical investigation';
  source.sections = [{ id: 'body-section', title: '', blocks: [
    { id: 'title-paragraph', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: fullTitle, marks: [{ type: 'bold' }] }] },
    ] }) },
    { id: 'text', type: 'paragraph', content: 'Text' },
  ] }];
  const result = mergeOmiDocumentAsStudy(volume, source);
  assert.equal(result.importedSections.length, 1);
  assert.equal(result.importedSections[0]?.blocks[0]?.type, 'heading');
  assert.equal(result.importedSections[0]?.blocks[0]?.id, result.idMap.get('title-paragraph'));
  source.sections[0]!.blocks[0]!.content = fullTitle;
  const prose = mergeOmiDocumentAsStudy(volume, source);
  assert.equal(prose.importedSections.length, 2);
  assert.equal(prose.importedSections[1]?.blocks[0]?.content, fullTitle);
});

test('ordered batch assembly matches sequential imports without rescanning the original volume', () => {
  const timestamp='2026-12-02T10:00:00.000Z';
  const volume=extractManuscriptState(createBlankManuscript({kind:'volume',title:'Issue'}));
  volume.sections=[{id:'reserved-section',title:'Original',blocks:[{id:'reserved-block',type:'paragraph',content:'Original text'}]}];
  const sources=Array.from({length:24},(_,index)=>{
    const source=extractManuscriptState(createBlankManuscript({title:'Study '+index}));
    // Identical local IDs in every source exercise cross-study remapping.
    source.id='source';
    source.sections=[{id:'section',title:'Body',blocks:[{id:'block',type:'paragraph',
      content:JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Study '+index}]}]})}]}];
    source.annotations=[{id:'note',type:'note',targetBlockId:'block',anchorId:'anchor',body:'Note '+index,renderingHint:'footnote'}];
    source.agents=[]; source.contributions=[];
    return source;
  });
  const generator=()=>{let index=0;return ()=>index++===0?'reserved-block':'batch-'+index;};
  const sequentialId=generator(),batchId=generator();
  let sequential=volume;
  const before=JSON.stringify({volume,sources});
  for(const source of sources) sequential=mergeOmiDocumentAsStudy(sequential,source,{importedAt:timestamp,createId:sequentialId}).state;
  let baseReads=0;
  Object.defineProperty(volume.sections[0]!.blocks[0]!,'content',{enumerable:true,configurable:true,get(){baseReads++;return 'Original text';}});
  const batch=createOmiStudyImportBatch(volume);
  const roots=sources.map(source=>batch.append(source,{importedAt:timestamp,createId:batchId}).rootSectionId);
  assert.equal(baseReads,1,'original structured content must not be scanned again on each append');
  const result=batch.finish();
  assert.deepEqual(result,sequential);
  assert.equal(new Set(roots).size,sources.length);
  assert.equal(new Set(result.annotations.map(note=>note.id)).size,sources.length);
  assert.equal(JSON.stringify({volume,sources}),before);
  assert.throws(()=>batch.append(sources[0]!),/already finished/);
  assert.throws(()=>batch.finish(),/already finished/);
});

test('failed batch append does not mutate destination or prior source objects',()=>{
  const volume=extractManuscriptState(createBlankManuscript({kind:'volume',title:'Destination'}));
  const source=extractManuscriptState(createBlankManuscript({title:'Valid'}));
  const before=JSON.stringify({volume,source});
  const batch=createOmiStudyImportBatch(volume);
  batch.append(source);
  assert.throws(()=>batch.append(source,{createId:()=>{throw new Error('ID allocation failed');}}),/ID allocation failed/);
  assert.throws(()=>batch.finish(),/already finished/);
  assert.throws(()=>batch.append(source),/already finished/);
  assert.equal(JSON.stringify({volume,source}),before);
});
