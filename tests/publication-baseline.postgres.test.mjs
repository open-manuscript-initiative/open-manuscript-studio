import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from '../server/node_modules/pg/lib/index.js';
import { PrismaPg } from '../server/node_modules/@prisma/adapter-pg/dist/index.js';
import { PrismaClient } from '../server/dist/generated/prisma/client.js';

const url = process.env.OMI_TEST_POSTGRES_URL;
if (!url) throw new Error('OMI_TEST_POSTGRES_URL is required for the publication baseline migration.');

test('adding publication storage preserves legacy snapshots and admits one concurrent writer per version', async t => {
  const schema = 'publication_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const scoped = new URL(url);
  scoped.searchParams.set('options', '-csearch_path=' + schema);
  const sql = new pg.Client({ connectionString: scoped.href });
  const orm = new PrismaClient({ adapter: new PrismaPg({ connectionString: scoped.href }, { schema }) });
  t.after(async () => {
    try {
      await orm.$disconnect();
      await sql.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally { await admin.end(); }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  await sql.connect();
  await sql.query('CREATE TABLE collaborative_documents (id VARCHAR(128) PRIMARY KEY); CREATE TABLE users (id UUID PRIMARY KEY)');
  const apply = async directory => sql.query(await readFile(new URL('../server/prisma/migrations/' + directory + '/migration.sql', import.meta.url), 'utf8'));
  await apply('20260927190000_add_collaboration_state_and_tickets');
  await apply('20260929110000_add_collaborative_manuscript_packages');
  const id = 'existing-scoped-manuscript';
  await sql.query('INSERT INTO collaborative_documents VALUES ($1)', [id]);
  await sql.query('INSERT INTO collaborative_document_states VALUES ($1,$2,now())', [id, Buffer.from([0, 255, 17])]);
  await sql.query('INSERT INTO collaborative_document_packages VALUES ($1,$2,$3,$4,now())',
    [id, Buffer.from([250, 12, 0]), 'a'.repeat(64), 'v1']);
  const legacy = async () => (await sql.query('SELECT * FROM collaborative_document_states JOIN collaborative_document_packages USING (document_id)')).rows;
  const before = await legacy();
  await apply('20261206180000_collaborative_publication_baseline');
  process.env.DATABASE_URL = scoped.href;
  globalThis.prisma = orm;
  const { publicationBaselineStore: store } = await import('../server/dist/collaboration/publicationBaselineStore.js');
  assert.equal(await store.load(id), null);
  const revisionId = 'revision-one', studyRoots = ['first'];
  const bytes = Buffer.from(JSON.stringify({ format: 'omi:publication-baseline-bytes:1', manuscriptId: id,
    revisionId, studyRoots, state: { id, sections: [] } }));
  const baseline = { documentId: id, revisionId, studyRoots, bytes };
  const writes = [Uint8Array.of(1), Uint8Array.of(2)];
  const initialized = await Promise.all(writes.map(state => store.initialize(baseline, state)));
  assert.equal(initialized.filter(Boolean).length, 1);
  const stored = await store.load(id);
  assert.deepEqual(stored.state, writes[initialized.indexOf(true)]);
  assert.equal(stored.stateVersion, 0);
  // Upgrade a populated baseline using the exact production migration.
  await apply('20261207100000_retain_publication_source_package');
  const source = () => sql.query('SELECT source_package FROM collaborative_publication_baselines WHERE document_id = $1', [id]);
  assert.equal((await source()).rows[0].source_package, null);
  const packageBytes = Buffer.from([0, 255, 17, 128]);
  await sql.query('UPDATE collaborative_publication_baselines SET source_package = $1 WHERE document_id = $2', [packageBytes, id]);
  assert.deepEqual(await store.load(id), stored);
  const candidates = [Uint8Array.of(3), Uint8Array.of(4)];
  const committed = await Promise.all(candidates.map(state => store.saveState(stored, state)));
  assert.equal(committed.filter(Boolean).length, 1);
  assert.equal(await store.saveState(stored, Uint8Array.of(9)), false);
  await orm.$disconnect();
  const restored = await store.load(id);
  assert.equal(restored.stateVersion, 1);
  assert.deepEqual(restored.state, candidates[committed.indexOf(true)]);
  assert.deepEqual(restored.bytes, new Uint8Array(bytes));
  assert.deepEqual((await source()).rows[0].source_package, packageBytes);
  assert.deepEqual(await legacy(), before);
});
