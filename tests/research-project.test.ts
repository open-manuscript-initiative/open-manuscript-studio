import './research-publication.test.ts';
import { createHash } from 'node:crypto';
import { checkedReceipt, confirmProjectWrite, prepareVerifiedProjectBackup, serializeProjectRescueTransport, receiptLimit, reviewProjectReceipt } from '../src/modules/genealogy/projectReadback.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createGraphWorkspace, newGraphNode, mergeGraphs } from '../src/modules/genealogy/model.ts';
import { createResearchProjectFile, parseResearchProjectFile, parseLinkedResearchProjectFile, serializeLinkedResearchProjectFile, researchProjectGraph } from '../src/modules/genealogy/projectFile.ts';
import { createGraphStore } from '../src/modules/genealogy/workspaceStore.ts';
const golden = () => JSON.parse(readFileSync(new URL('../src/schemas/fixtures/research-project-0.1.json', import.meta.url), 'utf8'));
const now='2026-11-15T08:00:00.000Z';

test('canonical golden survives an unrelated graph edit with identity, createdAt, unknown fields and resources intact', () => {
  const p=parseResearchProjectFile(JSON.stringify(golden()));
  const g=researchProjectGraph(p);g.nodes.push({...newGraphNode('synthetic-person'),label:'Synthetic author'});
  const edited=createResearchProjectFile(g,now,p);
  assert.equal(edited.projectId,p.projectId); assert.equal(edited.createdAt,p.createdAt);assert.equal(edited.updatedAt,now);
  assert.deepEqual(edited.resources[1],p.resources[1]);assert.deepEqual(edited.extensions,p.extensions);
  assert.deepEqual(edited.resources[0].extensions,p.resources[0].extensions);
  assert.equal(researchProjectGraph(parseResearchProjectFile(JSON.stringify(edited))).nodes[0].label,'Synthetic author');
});

test('prototype and bare graph are explicit migration inputs; original prototype is retained', () => {
  const graph=createGraphWorkspace();graph.title='Old graph';
  const source=JSON.stringify({format:'org.omi.research-project',version:1,projectId:graph.projectId,title:graph.title,modifiedAt:now,resources:[{id:'org.omi.genealogy-graph',schema:graph.schema,data:graph}],future:{keep:true}},null,2);
  const result=parseResearchProjectFile(source,now);
  assert.equal(result.format,'omi-research-project');assert.equal(result.version,'0.1.0');assert.equal(result.projectId,graph.projectId);
  assert.equal((result.extensions as Record<string,{source:string}>)['https://openmanuscript.org/extensions/research-project-migration/1'].source,source);
  assert.equal(parseResearchProjectFile(JSON.stringify(graph),now).projectId,graph.projectId);
  const canonical=parseResearchProjectFile(JSON.stringify(result));assert.deepEqual(canonical,result);
});

test('linked project reads and writes require an unambiguous canonical file, without implicit migration', () => {
  const base = golden();
  const valid = JSON.stringify(base, null, 2);
  assert.deepEqual(parseLinkedResearchProjectFile(valid + '\n'), base);
  assert.deepEqual(parseLinkedResearchProjectFile(serializeLinkedResearchProjectFile(base)), base);
  const graph = createGraphWorkspace();
  const legacy = JSON.stringify({format:'org.omi.research-project',version:1,projectId:graph.projectId,title:graph.title,
    resources:[{id:'org.omi.genealogy-graph',schema:graph.schema,data:graph}]});
  // The explicit import path remains available, retaining the original.
  assert.equal(parseResearchProjectFile(legacy, now).projectId, graph.projectId);
  assert.equal(parseResearchProjectFile(JSON.stringify(graph), now).format, 'omi-research-project');
  for (const raw of [legacy, JSON.stringify(graph), '{"format":"ignored",' + valid.slice(1),
    '{"opaque":{"x":1,"\\u0078":2},' + valid.slice(1),
    '{"opaque":9007199254740993,' + valid.slice(1), '{"opaque":1e999,' + valid.slice(1)])
    assert.throws(() => parseLinkedResearchProjectFile(raw), /linked-project-invalid/);
  for (const opaque of [Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => serializeLinkedResearchProjectFile({ ...base, opaque }), /linked-project-invalid/);
});

test('invalid versions, timestamps, duplicate IDs, ambiguous/unresolved resources and unsupported graph schema are rejected without mutating source', () => {
  const base=golden();
  assert.throws(() => parseResearchProjectFile(JSON.stringify({ ...createGraphWorkspace(), format: 'omi-research-project', version: '9.0.0' })));
  for (const patch of [{version:'9.0.0'},{createdAt:'2026-02-30T00:00:00Z'},{updatedAt:'bad'},
    {resources:[base.resources[0],base.resources[0]]},
    {resources:[{...base.resources[0],path:'../escape',sizeBytes:1,sha256:'0'.repeat(64)}]},
    {resources:[{...base.resources[0],inline:undefined,path:'resources/data.json',sizeBytes:1,sha256:'0'.repeat(64)}]},
    {resources:[{...base.resources[0],schemaVersion:'future'}]},
    {resources:[{...base.resources[0],inline:{...base.resources[0].inline,projectId:'other'}}]}]) {
    const value={...base,...patch};const raw=JSON.stringify(value);
    assert.throws(()=>parseResearchProjectFile(raw));assert.equal(JSON.stringify(value),raw);
  }
});

test('opening, adding, undoing and reloading preserve distinct project identities and leave legacy keys unchanged', async () => {
  const legacy=createGraphWorkspace();legacy.nodes=[newGraphNode('existing')];delete legacy.projectId;
  const source=structuredClone(legacy);const values=new Map<string,unknown>([['user/workspace',legacy]]);
  const storage={read:async(k:string)=>values.get(k),write:async(k:string,v:unknown)=>{values.set(k,structuredClone(v));}};
  const s=createGraphStore(storage);await s.load('user/workspace');
  assert.deepEqual(values.get('user/workspace'),source);assert.equal(values.size,1);
  const destinationId=s.snapshot('user/workspace').workspace.projectId;
  const incoming=golden();s.openProject('user/workspace',incoming);await s.flush('user/workspace');
  assert.equal(s.snapshot('user/workspace').project.projectId,incoming.projectId);
  s.update('user/workspace',g=>({...g,nodes:[newGraphNode('new')]}));await s.flush('user/workspace');
  const reopened=createGraphStore(storage);await reopened.load('user/workspace');
  assert.deepEqual(reopened.snapshot('user/workspace').project.resources[1],incoming.resources[1]);
  assert.equal(reopened.snapshot('user/workspace').workspace.nodes[0].id,'new');
  s.undo('user/workspace');s.undo('user/workspace');await s.flush('user/workspace');
  assert.equal(s.snapshot('user/workspace').project.projectId,destinationId);
  const before=s.snapshot('user/workspace').project;
  s.update('user/workspace',g=>mergeGraphs(g,researchProjectGraph(incoming),()=>crypto.randomUUID()));await s.flush('user/workspace');
  assert.equal(s.snapshot('user/workspace').project.projectId,destinationId);
  assert.equal(s.snapshot('user/workspace').project.createdAt,before.createdAt);
  assert.deepEqual(values.get('user/workspace'),source);
});

test('a failed package write cannot advance the selected-project binding or claim a save', async () => {
  const values=new Map<string,unknown>();let fail=false;
  const storage={read:async(k:string)=>values.get(k),write:async(k:string,v:unknown)=>{if(fail)throw Error('quota');values.set(k,structuredClone(v));}};
  const s=createGraphStore(storage);await s.load('key');s.update('key',g=>({...g,title:'Before'}));await s.flush('key');
  const before=structuredClone(values.get('key:project-binding-v1'));fail=true;
  s.openProject('key',golden());await s.flush('key');
  assert.equal(s.snapshot('key').status,'error');assert.deepEqual(values.get('key:project-binding-v1'),before);
  assert.equal(s.snapshot('key').project.projectId,golden().projectId);
});


test('selected-file receipt covers exact UTF-8 bytes and never includes project data', async () => {
  const bytes = Buffer.from(JSON.stringify({ ...golden(), title: 'Árvíz 🌳' }, null, 2) + '\n');
  const actual = Buffer.concat([Buffer.from('x'), bytes, Buffer.from('y')]).subarray(1, bytes.length + 1);
  const receipt = await confirmProjectWrite(bytes, actual);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(receipt, {
    profile: 'urn:omi:profile:linked-project-readback:0.1.0',
    placement: 'selected-file', sizeBytes: bytes.length, sha256,
  });
  assert.deepEqual(checkedReceipt(receipt, bytes.length, sha256), receipt);
  for (const invalid of [undefined, { ...receipt, uri: 'private' }, { ...receipt, placement: 'cloud' },
    { ...receipt, sizeBytes: bytes.toString().length }, { ...receipt, sha256: '0'.repeat(64) }])
    assert.equal(checkedReceipt(invalid, bytes.length, sha256), undefined);
});

test('readback rejects a BOM, newline conversion, same-size edits, reformatting and truncation', async () => {
  const bytes = Buffer.from(JSON.stringify(golden(), null, 2) + '\n');
  // Change exactly one byte while preserving both length and JSON content.
  const sameSize = Buffer.from(bytes);
  assert.equal(sameSize.at(-1), 0x0a);
  sameSize[sameSize.length - 1] = 0x20;
  for (const actual of [Buffer.concat([Buffer.from([239, 187, 191]), bytes]),
    Buffer.from(bytes.toString().replaceAll('\n', '\r\n')), sameSize,
    Buffer.from(JSON.stringify(golden())), bytes.subarray(0, -1), new Uint8Array()])
    assert.equal(await confirmProjectWrite(bytes, actual), undefined);
});

test('saved receipt identifies the matching copy even when the primary is truncated', async () => {
  const file = Buffer.from(JSON.stringify(golden()) + '\n');
  const other = file.subarray(0, -1);
  const empty = Buffer.alloc(0);
  const receipt = Buffer.from(JSON.stringify(await confirmProjectWrite(file, file)));
  for (const [primary, copy, code] of [
    [file, undefined, 'RECEIPT_MATCH'], [other, undefined, 'FILE_MISMATCH'],
    [file, file, 'ORIGINAL_MATCH'], [file, other, 'ORIGINAL_MISMATCH'],
    [other, file, 'ORIGINAL_ONLY_MATCH'], [empty, file, 'ORIGINAL_ONLY_MATCH'],
    [other, empty, 'NEITHER_MATCH'], [empty, empty, 'NEITHER_MATCH'],
  ] as const) {
    const result = await reviewProjectReceipt(primary, receipt, copy);
    assert.deepEqual(result, { code, sizeBytes: primary.length, sha256: createHash('sha256').update(primary).digest('hex') });
  }
});

test('rejects invalid receipts including escaped duplicates and oversized data', async () => {
  const file = Buffer.from('Őrség');
  const record = await confirmProjectWrite(file, file);
  const valid = JSON.stringify(record);
  const duplicate = '{"\\u0073izeBytes":1,' + valid.slice(1);
  for (const bad of [Buffer.from(duplicate), Buffer.from([255]), Buffer.from('null'), Buffer.from('[]'),
    ...[{ profile: 'other' }, { placement: 'cloud' }, { extra: 'x' }, { sha256: 'A'.repeat(64) },
      { sizeBytes: 0 }, { sizeBytes: '1' }, { sizeBytes: 1.5 }, { sizeBytes: 67108865 }]
      .map(fields => Buffer.from(JSON.stringify({ ...record, ...fields })))])
    assert.equal((await reviewProjectReceipt(file, bad, file)).code, 'RECEIPT_INVALID');
  assert.equal((await reviewProjectReceipt(file, Buffer.from(valid.padEnd(receiptLimit)))).code, 'RECEIPT_MATCH');
  assert.equal((await reviewProjectReceipt(file, Buffer.alloc(receiptLimit + 1))).code, 'RESOURCE_LIMIT');
  assert.equal((await reviewProjectReceipt(file, Buffer.from(valid), Buffer.alloc(67108865))).code, 'RESOURCE_LIMIT');
});

test('a separate rescue copy requires both a byte-matching receipt and a strictly readable project', async () => {
  const valid = Buffer.from('\ufeff' + JSON.stringify(golden(), null, 2).replaceAll('\n', '\r\n') + '\r\n');
  const source = Buffer.from(valid);
  const primary = valid.subarray(0, -20);
  const primaryBefore = Buffer.from(primary);
  const record = Buffer.from(JSON.stringify(await confirmProjectWrite(source, source)));
  assert.equal((await reviewProjectReceipt(primary, record, source)).code, 'ORIGINAL_ONLY_MATCH');
  const rescue = await prepareVerifiedProjectBackup(source, record);
  assert.ok(rescue);
  source.fill(0); // prepared download cannot be altered through the input buffer
  const recovered = Buffer.from(await rescue.arrayBuffer());
  assert.deepEqual(recovered, valid);
  const transport = await serializeProjectRescueTransport(rescue);
  assert.deepEqual(Buffer.from(transport.serialized, 'utf8'), valid);
  assert.equal(transport.sizeBytes, valid.length);
  assert.equal(transport.expectedSha256, createHash('sha256').update(valid).digest('hex'));
  await assert.rejects(serializeProjectRescueTransport(new Blob(['{}'])));
  await assert.rejects(serializeProjectRescueTransport(new Blob([new Uint8Array([255])])));
  assert.deepEqual(primary, primaryBefore);
  assert.deepEqual(parseLinkedResearchProjectFile(new TextDecoder('utf-8', { fatal: true }).decode(recovered)), golden());
  assert.equal(await prepareVerifiedProjectBackup(primary, record), undefined);
  assert.equal(await prepareVerifiedProjectBackup(valid, Buffer.from('{}')), undefined);
  for (const invalid of [Buffer.from('{}'), Buffer.from([255]), Buffer.from('{"format":"duplicate",' + JSON.stringify(golden()).slice(1))]) {
    const badReceipt = Buffer.from(JSON.stringify(await confirmProjectWrite(invalid, invalid)));
    assert.equal((await reviewProjectReceipt(primary, badReceipt, invalid)).code, 'ORIGINAL_ONLY_MATCH');
    assert.equal(await prepareVerifiedProjectBackup(invalid, badReceipt), undefined);
  }
});
