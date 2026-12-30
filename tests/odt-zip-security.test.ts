import assert from 'node:assert/strict';
import test from 'node:test';
import { OdtZip } from '../src/services/odtZip.ts';
import { buildOdtExport } from '../src/services/exportOdt.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { createZipFixture as zip } from './zipFixture.ts';

const limits = { partBytes: 1024, totalBytes: 2048, entries: 10 };
const reader = (bytes: Uint8Array) => new OdtZip(bytes.slice().buffer, limits);

test('accepts STORE, DEFLATE and data-descriptor archives and counts repeated reads only once', async () => {
  const r=reader(zip([{name:'stored',text:'Synthetic'},{name:'deflated',text:'S'.repeat(900),deflate:true,descriptor:true}]));
  assert.equal(await r.text('stored'),'Synthetic'); assert.equal((await r.data('deflated')).length,900);
  assert.equal((await r.data('deflated')).length,900);
});
test('rejects forged stored lengths and declared aggregate/entry quotas before parsing', () => {
  assert.throws(()=>reader(zip([{name:'content.xml',text:'S'.repeat(1025),declared:1}])),/stored size/);
  assert.throws(()=>reader(zip([{name:'a',text:'S'.repeat(900)},{name:'b',text:'S'.repeat(900)},{name:'c',text:'S'.repeat(900)}])),/quota/);
  assert.throws(()=>new OdtZip(zip([{name:'a',text:'A'},{name:'b',text:'B'}]).slice().buffer,{entries:1}),/quota/);
});
test('aborts forged deflate expansion using actual output bytes before full materialization', async () => {
  const r=reader(zip([{name:'content.xml',text:'S'.repeat(100_000),declared:1,deflate:true}]));
  await assert.rejects(()=>r.data('content.xml'),/actual expanded size quota/);
});
test('rejects CRC corruption, duplicate names, unsafe paths, malformed local headers and truncation', async () => {
  await assert.rejects(()=>reader(zip([{name:'a',text:'Synthetic',crc:1}])).data('a'),/CRC32/);
  assert.throws(()=>reader(zip([{name:'a',text:'A'},{name:'a',text:'B'}])),/duplicate/);
  assert.throws(()=>reader(zip([{name:'../unsafe',text:'A'}])),/Unsafe/);
  const broken=zip([{name:'a',text:'A'}]);new DataView(broken.buffer).setUint32(0,0,true);
  assert.throws(()=>reader(broken),/local header/);
  assert.throws(()=>reader(new Uint8Array([1,2,3])),/end-of-central/);
});
test('ODT reports every unsupported source link, preserves original OMI and keeps diagnostics content-free', () => {
  const m=createVersionedTestManuscript();m.sourceAttributions=[{id:'synthetic-link',sourceObjectId:m.sections[0].blocks[0].id,targetBibliographicRecordId:'synthetic-source',predicate:'prov:wasDerivedFrom',assertionStatus:'author-confirmed'}];
  m.bibliographicRecords=[{id:'synthetic-source',title:'PRIVATE-SYNTHETIC-LABEL',type:'dataset',contributors:[],identifiers:[],status:'provisional'}];
  const before=JSON.stringify(m), result=buildOdtExport(m);
  assert.equal(result.diagnostics.length,1);assert.equal(result.diagnostics[0].code,'source-attribution-not-preserved');assert.equal(result.diagnostics[0].targetId,'synthetic-link');
  assert.ok(result.warnings.some(w=>w.includes('structured OMI source-attribution')));
  assert.equal(JSON.stringify(result.diagnostics).includes('PRIVATE-SYNTHETIC-LABEL'),false);assert.equal(JSON.stringify(m),before);
});
