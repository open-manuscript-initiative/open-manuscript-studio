import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = new URL('../scripts/production-rollback.sh', import.meta.url).pathname;
const onLinux = process.platform === 'linux';

function git(repo, ...args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'omi-deploy-rollback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const web = join(root, 'web');
  const snapshot = join(root, 'snapshot');
  mkdirSync(join(repo, 'server', 'dist'), { recursive: true });
  mkdirSync(join(repo, 'server', 'node_modules'), { recursive: true });
  mkdirSync(web);
  // Mirror the pre-migration backup executable into the simulated deployment
  // checkout; the production gate resolves it from its repository directory.
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  writeFileSync(join(repo, 'scripts', 'backup-reviewed-migration.mjs'),
    readFileSync(new URL('../scripts/backup-reviewed-migration.mjs', import.meta.url)));
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'version.txt'), 'v1');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'v1');
  const previous = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'version.txt'), 'v2');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'v2');
  const current = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(web, 'index.html'), '<p>previous published web</p>');
  writeFileSync(join(repo, 'server', 'dist', 'server.js'), 'previous compiled API');
  writeFileSync(join(repo, 'server', 'node_modules', 'runtime.txt'), 'previous runtime modules');
  const env = {
    ...process.env,
    STUDIO_REPOSITORY_DIR: repo,
    STUDIO_WEB_ROOT: web,
    STUDIO_PREVIOUS_SHA: previous,
    STUDIO_TARGET_SHA: current,
    STUDIO_ROLLBACK_SKIP_RESTART: '1',
  };
  return { root, repo, web, snapshot, env, previous, current };
}

test('production beta snapshot restores previous binaries and code without reverting user data', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], { env: f.env, encoding: 'utf8' });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
  assert.equal(readFileSync(join(f.snapshot, 'previous-sha'), 'utf8').trim(), f.previous);

  writeFileSync(join(f.web, 'index.html'), '<p>failed update</p>');
  writeFileSync(join(f.repo, 'server', 'dist', 'server.js'), 'failed compiled API');
  writeFileSync(join(f.repo, 'server', 'node_modules', 'runtime.txt'), 'failed runtime modules');
  writeFileSync(join(f.root, 'user-data.txt'), 'edits made during the trial');

  const restore = spawnSync('bash', [join(f.snapshot, 'rollback.sh'), 'restore', f.snapshot], {
    env: f.env, encoding: 'utf8',
  });
  assert.equal(restore.status, 0, restore.stderr || restore.stdout);
  assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.previous);
  assert.equal(readFileSync(join(f.web, 'index.html'), 'utf8'), '<p>previous published web</p>');
  assert.equal(readFileSync(join(f.repo, 'server', 'dist', 'server.js'), 'utf8'), 'previous compiled API');
  assert.equal(readFileSync(join(f.repo, 'server', 'node_modules', 'runtime.txt'), 'utf8'), 'previous runtime modules');
  assert.equal(readFileSync(join(f.root, 'user-data.txt'), 'utf8'), 'edits made during the trial');
});

test('automatic code-only rollback refuses database migrations without a separate backup plan', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  mkdirSync(join(f.repo, 'server', 'prisma', 'migrations', '20261101_test'), { recursive: true });
  writeFileSync(join(f.repo, 'server', 'prisma', 'migrations', '20261101_test', 'migration.sql'),
    'ALTER TABLE manuscript ADD COLUMN test_only TEXT;');
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'unsafe migration');

  const denied = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: git(f.repo, 'rev-parse', 'HEAD') }, encoding: 'utf8',
  });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /Migration changes require a reviewed database backup/);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});


function reviewedMigration(f, sql = readFileSync(
  new URL('../server/prisma/migrations/20261109060000_android_closed_test_signups/migration.sql', import.meta.url),
  'utf8',
)) {
  const dir = join(f.repo, 'server/prisma/migrations/20261109060000_android_closed_test_signups');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), sql);
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'migration');
  return git(f.repo, 'rev-parse', 'HEAD');
}

function fakePostgres(f, fail = false) {
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pg_dump'), fail ? '#!/bin/sh\nexit 1\n' :
    [
      '#!/bin/sh',
      'set -eu',
      "archive=''",
      'for arg in "$@"; do',
      '  case "$arg" in --file=*) archive=$(echo "$arg" | cut -d= -f2-) ;; esac',
      'done',
      'test -n "$archive"',
      'test -n "$PGPASSWORD"',
      "printf 'fake custom-format archive\\n' > \"$archive\"",
    ].join('\n') + '\n');
  writeFileSync(join(bin, 'pg_restore'), '#!/bin/sh\nset -eu\nfor arg in "$@"; do :; done\ntest -s "$arg"\n');
  chmodSync(join(bin, 'pg_dump'), 0o700);
  chmodSync(join(bin, 'pg_restore'), 0o700);
  writeFileSync(join(f.repo, 'server', '.env'),
    'DATABASE_URL=postgresql://test:secret@127.0.0.1:5432/omi_ci?schema=public\n' +
    'IDENTITY_DATABASE_URL=postgresql://test:secret@127.0.0.1:5432/identity_ci?schema=public\n');
  return { ...f.env, PATH: bin + ':' + process.env.PATH };
}

test('reviewed additive migration creates two validated backups before runtime snapshot', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f);
  const env = { ...fakePostgres(f), STUDIO_TARGET_SHA: target };
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
  assert.ok(existsSync(join(f.snapshot, 'reviewed-migration')));
  for (const db of ['studio', 'identity']) {
    assert.ok(readFileSync(join(f.snapshot, 'database', db + '.dump')).length > 0);
  }
  const manifest = JSON.parse(readFileSync(join(f.snapshot, 'database', 'manifest.json'), 'utf8'));
  assert.equal(manifest.restoreWasTested, false);
  assert.equal(manifest.archives.length, 2);
  assert.doesNotMatch(JSON.stringify(manifest), /secret|postgresql:\/\//);
  writeFileSync(join(f.web, 'index.html'), '<p>failed deploy</p>');
  const restored = spawnSync('bash', [join(f.snapshot, 'rollback.sh'), 'restore', f.snapshot], {
    env, encoding: 'utf8',
  });
  assert.equal(restored.status, 0, restored.stderr || restored.stdout);
  assert.equal(readFileSync(join(f.web, 'index.html'), 'utf8'), '<p>previous published web</p>');
  assert.ok(existsSync(join(f.snapshot, 'database', 'studio.dump')));
});

test('reviewed migration refuses deployment when backup fails', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f);
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f, true), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /backup blocked/i);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

test('modifying approved SQL prevents automatic migration', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f, 'DROP TABLE manuscripts;\n');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /pinned reviewed blob/);
});

test('an accompanying unreviewed identity migration blocks automatic rollout', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  reviewedMigration(f);
  const dir = join(f.repo, 'server/prisma/identity/migrations/20261109_unreviewed');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), 'ALTER TABLE users ADD COLUMN test TEXT;\n');
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'identity migration');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: git(f.repo, 'rev-parse', 'HEAD') }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});


function fakePrismaStatus(f, { pending = true, identityPending = false, identityPendingNames = ['20261110_unreviewed_identity'], unknown = false, pendingNames = ['20261109060000_android_closed_test_signups'] } = {}) {
  const bin = join(f.repo, 'server', 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(f.repo, 'scripts', 'reviewed-migration-status.mjs'),
    readFileSync(new URL('../scripts/reviewed-migration-status.mjs', import.meta.url)));
  const cli = [
    '#!/bin/sh',
    'case "$*" in',
    '  *prisma.identity.config.ts*)',
    identityPending
      ? "    echo 'Following migration have not yet been applied:'; " + identityPendingNames.map((name) => "echo '" + name + "'").join('; ') + "; echo 'To apply migrations in production run prisma migrate deploy.'; exit 1 ;;"
      : "    echo 'Database schema is up to date!'; exit 0 ;;",
    '  *)',
    unknown
      ? "    echo 'Following migration have not yet been applied:'; echo '20261110_unreviewed'; exit 1 ;;"
      : pending
        ? "    echo 'Following migration have not yet been applied:'; " + pendingNames.map((name) => "echo '" + name + "'").join('; ') + "; echo 'To apply migrations in production run prisma migrate deploy.'; exit 1 ;;"
        : "    echo 'Database schema is up to date!'; exit 0 ;;",
    'esac',
  ].join('\n') + '\n';
  writeFileSync(join(bin, 'prisma'), cli);
  chmodSync(join(bin, 'prisma'), 0o700);
}

test('manual checkout at target SHA still requires backups for pending migration', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f);
  const env = {
    ...fakePostgres(f),
    STUDIO_PREVIOUS_SHA: target,
    STUDIO_TARGET_SHA: target,
  };
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.match(snapshot.stdout, /Detected pending reviewed migration/);
  assert.ok(existsSync(join(f.snapshot, 'database', 'studio.dump')));
  assert.ok(existsSync(join(f.snapshot, 'database', 'identity.dump')));
  assert.ok(existsSync(join(f.snapshot, 'reviewed-migration')));
});

test('already-applied migration after manual checkout needs no extra dumps', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f, { pending: false });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_PREVIOUS_SHA: target, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
  assert.equal(existsSync(join(f.snapshot, 'database')), false);
});

test('unknown pending migration after manual checkout blocks deployment', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f, { unknown: true });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_PREVIOUS_SHA: target, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /Pending database migration preflight failed/);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

test('unapplied identity migration after manual checkout blocks deployment', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedMigration(f);
  fakePrismaStatus(f, { identityPending: true });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_PREVIOUS_SHA: target, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /Pending database migration preflight failed/);
});

function reviewedAuditIndexMigration(f, sql = readFileSync(
  new URL('../server/prisma/migrations/20261116110000_audit_retention_created_at_indexes/migration.sql', import.meta.url),
  'utf8',
)) {
  const dir = join(f.repo, 'server/prisma/migrations/20261116110000_audit_retention_created_at_indexes');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), sql);
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'reviewed index migration');
  return git(f.repo, 'rev-parse', 'HEAD');
}

test('pinned audit-index migration requires two validated backups before deploy', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedAuditIndexMigration(f);
  fakePrismaStatus(f, { pendingNames: ['20261116110000_audit_retention_created_at_indexes'] });
  const env = { ...fakePostgres(f), STUDIO_TARGET_SHA: target };
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
  assert.ok(existsSync(join(f.snapshot, 'database', 'studio.dump')));
  assert.ok(existsSync(join(f.snapshot, 'database', 'identity.dump')));
});

test('changed audit-index migration SQL remains blocked even if additive looking', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const original = readFileSync(new URL('../server/prisma/migrations/20261116110000_audit_retention_created_at_indexes/migration.sql', import.meta.url), 'utf8');
  const target = reviewedAuditIndexMigration(f, original + '\nCREATE INDEX fake ON users (id);\n');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /pinned reviewed blob/i);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

test('additional unapproved migration bundled with audit indexes is blocked', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  reviewedAuditIndexMigration(f);
  const dir = join(f.repo, 'server/prisma/migrations/20261117_unreviewed');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), 'DROP TABLE manuscripts;\n');
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'unapproved migration');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: git(f.repo, 'rev-parse', 'HEAD') }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /manual migration rollout/);
});

test('unexpected pending DB migration still blocks reviewed audit-index deployment', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedAuditIndexMigration(f);
  fakePrismaStatus(f, { unknown: true });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /Pending database migration preflight failed/);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

test('both pinned migrations may be pending only with verified backups', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  reviewedMigration(f);
  const target = reviewedAuditIndexMigration(f);
  fakePrismaStatus(f, { pendingNames: [
    '20261109060000_android_closed_test_signups',
    '20261116110000_audit_retention_created_at_indexes',
  ] });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'database', 'manifest.json')));
});

const productionMigrationName = '20261116010000_add_editorial_production';
function reviewedProductionMigration(f, sql = readFileSync(
  new URL('../server/prisma/migrations/' + productionMigrationName + '/migration.sql', import.meta.url), 'utf8',
)) {
  const dir = join(f.repo, 'server/prisma/migrations', productionMigrationName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), sql);
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'reviewed production migration');
  return git(f.repo, 'rev-parse', 'HEAD');
}

test('editorial production deploy requires validated Studio and Identity backups and preserves them on rollback', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedProductionMigration(f);
  fakePrismaStatus(f, { pendingNames: [productionMigrationName] });
  const env = { ...fakePostgres(f), STUDIO_TARGET_SHA: target };
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  const manifest = JSON.parse(readFileSync(join(f.snapshot, 'database/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.archives.map(({ name }) => name), ['studio', 'identity']);
  assert.match(readFileSync(join(f.snapshot, 'reviewed-migration'), 'utf8'), /20261116010000_add_editorial_production/);
  writeFileSync(join(f.repo, 'server/dist/server.js'), 'failed API');
  const restore = spawnSync('bash', [join(f.snapshot, 'rollback.sh'), 'restore', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(restore.status, 0, restore.stderr || restore.stdout);
  assert.equal(readFileSync(join(f.repo, 'server/dist/server.js'), 'utf8'), 'previous compiled API');
  for (const db of ['studio', 'identity']) assert.ok(existsSync(join(f.snapshot, 'database', db + '.dump')));
});

test('editorial production deploy stops before runtime snapshot when backup fails', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedProductionMigration(f);
  fakePrismaStatus(f, { pendingNames: [productionMigrationName] });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f, true), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /backup blocked/i);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
  assert.equal(readFileSync(join(f.repo, 'server/dist/server.js'), 'utf8'), 'previous compiled API');
});

test('edited editorial production SQL is rejected despite using the reviewed name', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const original = readFileSync(new URL('../server/prisma/migrations/' + productionMigrationName + '/migration.sql', import.meta.url), 'utf8');
  const target = reviewedProductionMigration(f, original + '\nDROP TABLE users;\n');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /pinned reviewed blob/i);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

test('pending editorial production after manual checkout still requires fresh backups', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = reviewedProductionMigration(f);
  fakePrismaStatus(f, { pendingNames: [productionMigrationName] });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target, STUDIO_PREVIOUS_SHA: target }, encoding: 'utf8',
  });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.match(snapshot.stdout, /Detected pending reviewed migration/);
  assert.ok(existsSync(join(f.snapshot, 'database/manifest.json')));
});

test('all three reviewed migrations can be pending with fresh backups', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  reviewedMigration(f);
  reviewedAuditIndexMigration(f);
  const target = reviewedProductionMigration(f);
  fakePrismaStatus(f, { pendingNames: [
    '20261109060000_android_closed_test_signups',
    '20261116110000_audit_retention_created_at_indexes',
    productionMigrationName,
  ] });
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.equal(snapshot.status, 0, snapshot.stderr || snapshot.stdout);
  assert.ok(existsSync(join(f.snapshot, 'database/manifest.json')));
});

for (const [label, status] of [
  ['unrecognized Studio migration', { unknown: true }],
  ['unapplied Identity migration', { identityPending: true }],
]) {
  test('editorial production deploy rejects ' + label, { skip: !onLinux }, (t) => {
    const f = fixture(t);
    const target = reviewedProductionMigration(f);
    fakePrismaStatus(f, { pendingNames: [productionMigrationName], ...status });
    const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
      env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
    });
    assert.notEqual(snapshot.status, 0);
    assert.match(snapshot.stderr, /Pending database migration preflight failed/);
    assert.equal(existsSync(join(f.snapshot, 'database')), false);
    assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
  });
}

test('an unrelated SQL change bundled with editorial production stays blocked', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  reviewedProductionMigration(f);
  const dir = join(f.repo, 'server/prisma/migrations/20261117_unreviewed');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'migration.sql'), 'DROP TABLE users;\n');
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'unreviewed SQL');
  const snapshot = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_TARGET_SHA: git(f.repo, 'rev-parse', 'HEAD') }, encoding: 'utf8',
  });
  assert.notEqual(snapshot.status, 0);
  assert.match(snapshot.stderr, /manual migration rollout/);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

const ojsWritebackMigration = '20261128040000_ojs_role_writeback';
const translationAssignmentMigration = '20261128050000_translation_assignment_languages';
const translationIdentityMigration = '20261128050000_translation_profile_languages';
const studioTranslationMigrations = [ojsWritebackMigration, translationAssignmentMigration];

function installTranslationMigrations(f, { studio = true, identity = true, tamperIdentity = false } = {}) {
  const paths = [
    ...(studio ? studioTranslationMigrations.map(name => 'server/prisma/migrations/' + name) : []),
    ...(identity ? ['server/prisma/identity/migrations/' + translationIdentityMigration] : []),
  ];
  for (const dir of paths) {
    mkdirSync(join(f.repo, dir), { recursive: true });
    const sql = readFileSync(new URL('../' + dir + '/migration.sql', import.meta.url), 'utf8');
    writeFileSync(join(f.repo, dir, 'migration.sql'),
      sql + (tamperIdentity && dir.includes('/identity/') ? '\n-- changed SQL\n' : ''));
  }
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'reviewed translation migrations');
  return git(f.repo, 'rev-parse', 'HEAD');
}

function translationStatus(f, overrides = {}) {
  fakePrismaStatus(f, {
    pendingNames: studioTranslationMigrations,
    identityPending: true,
    identityPendingNames: [translationIdentityMigration],
    ...overrides,
  });
}

test('OJS and translation migrations across both databases require verified backups', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = installTranslationMigrations(f);
  translationStatus(f);
  const env = { ...fakePostgres(f), STUDIO_TARGET_SHA: target };
  const result = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const manifest = JSON.parse(readFileSync(join(f.snapshot, 'database/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.archives.map(a => a.name), ['studio', 'identity']);
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
  const restore = spawnSync('bash', [join(f.snapshot, 'rollback.sh'), 'restore', f.snapshot], { env, encoding: 'utf8' });
  assert.equal(restore.status, 0, restore.stderr || restore.stdout);
  assert.ok(existsSync(join(f.snapshot, 'database/identity.dump')));
  assert.match(restore.stdout, /does not undo data backfills/);
});

test('pending reviewed Identity migration alone still requires both backups after manual checkout', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = installTranslationMigrations(f, { studio: false });
  translationStatus(f, { pending: false });
  const result = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_PREVIOUS_SHA: target, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Detected pending reviewed migration/);
  assert.ok(existsSync(join(f.snapshot, 'database/studio.dump')));
  assert.ok(existsSync(join(f.snapshot, 'database/identity.dump')));
});

test('changed approved Identity SQL fails its blob pin even at an unchanged target', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = installTranslationMigrations(f, { tamperIdentity: true });
  translationStatus(f);
  const result = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...f.env, STUDIO_PREVIOUS_SHA: target, STUDIO_TARGET_SHA: target }, encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /pinned reviewed blob/);
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

for (const [label, overrides] of [
  ['unknown Identity migration alongside reviewed one', { identityPendingNames: [translationIdentityMigration, '20261128_unknown'] }],
  ['Studio migration name reported by Identity', { identityPendingNames: [ojsWritebackMigration] }],
  ['Identity migration name reported by Studio', { pendingNames: [translationIdentityMigration] }],
]) {
  test('translation rollout rejects ' + label, { skip: !onLinux }, (t) => {
    const f = fixture(t);
    const target = installTranslationMigrations(f);
    translationStatus(f, overrides);
    const result = spawnSync('bash', [script, 'snapshot', f.snapshot], {
      env: { ...fakePostgres(f), STUDIO_TARGET_SHA: target }, encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Pending database migration preflight failed/);
    assert.equal(existsSync(join(f.snapshot, 'database')), false);
  });
}

test('reviewed translation rollout blocks if either database backup cannot be verified', { skip: !onLinux }, (t) => {
  const f = fixture(t);
  const target = installTranslationMigrations(f);
  translationStatus(f);
  const env = { ...fakePostgres(f), STUDIO_TARGET_SHA: target };
  // Fail only the second dump, after the first archive has been written.
  const dump = join(f.root, 'bin', 'pg_dump');
  writeFileSync(dump, readFileSync(dump, 'utf8').replace('test -n "$archive"', 'test -n "$archive"\ncase "$archive" in */identity.dump) exit 1 ;; esac'));
  const result = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /backup blocked/i);
  assert.ok(existsSync(join(f.snapshot, 'database/studio.dump')));
  assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
});

const subscriptionIdentityMigrations = [
  "20261203060000_expand_workflow_role_preference",
  "20261203070000_institution_service_subscriptions",
  "20261203080000_institution_service_invitations",
  "20261203090000_one_time_institution_trial",
  "20261203100000_institution_monthly_service_usage",
  "20261203110000_institution_billing_drafts",
  "20261203120000_institution_sandbox_payments",
  "20261203130000_institution_renewal_requests",
  "20261203140000_institution_expiry_notices"
];
function reviewedSubscriptionMigrations(f, tamper = false) {
  for (const name of subscriptionIdentityMigrations) {
    const path = 'server/prisma/identity/migrations/' + name;
    mkdirSync(join(f.repo,path), {recursive:true});
    const sql = readFileSync(new URL('../'+path+'/migration.sql',import.meta.url),'utf8');
    writeFileSync(join(f.repo,path,'migration.sql'),sql+(tamper && name===subscriptionIdentityMigrations[0]?'\n-- changed bytes\n':''));
  }
  git(f.repo,'add','.');
  git(f.repo,'-c','user.email=ci@example.invalid','-c','user.name=CI','commit','-qm','subscription identity migrations');
  return git(f.repo,'rev-parse','HEAD');
}
for (const manual of [false,true]) {
  test('nine reviewed Identity migrations require both backups'+(manual?' after manual checkout':''), {skip:!onLinux},t=>{
    const f=fixture(t);
    const target=reviewedSubscriptionMigrations(f);
    fakePrismaStatus(f,{pending:false,identityPending:true,identityPendingNames:subscriptionIdentityMigrations});
    const result=spawnSync('bash',[script,'snapshot',f.snapshot],{env:{...fakePostgres(f),STUDIO_TARGET_SHA:target,...(manual?{STUDIO_PREVIOUS_SHA:target}:{})},encoding:'utf8'});
    assert.equal(result.status,0,result.stderr||result.stdout);
    assert.ok(existsSync(join(f.snapshot,'snapshot-complete')));
    for (const db of ['studio','identity'])assert.ok(existsSync(join(f.snapshot,'database',db+'.dump')));
  });
}
test('changed subscription SQL cannot pass the reviewed migration gate',{skip:!onLinux},t=>{
  const f=fixture(t),target=reviewedSubscriptionMigrations(f,true);
  const result=spawnSync('bash',[script,'snapshot',f.snapshot],{env:{...f.env,STUDIO_TARGET_SHA:target},encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/pinned reviewed blob/);
});
test('subscription migration backup failure keeps runtime unchanged',{skip:!onLinux},t=>{
  const f=fixture(t),target=reviewedSubscriptionMigrations(f);
  fakePrismaStatus(f,{pending:false,identityPending:true,identityPendingNames:subscriptionIdentityMigrations});
  const result=spawnSync('bash',[script,'snapshot',f.snapshot],{env:{...fakePostgres(f,true),STUDIO_TARGET_SHA:target},encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.equal(existsSync(join(f.snapshot,'snapshot-complete')),false);
  assert.equal(readFileSync(join(f.repo,'server/dist/server.js'),'utf8'),'previous compiled API');
});

const signatureMigrations = [
  '20261231210000_hybrid_publication_signatures',
  '20261231225000_signature_preservation',
  '20261231233500_archive_renewal_schedule',
  '20270101013000_publication_signature_lifecycle',
];

test('the full signature upgrade from the pre-hybrid release requires both backups', { skip: !onLinux }, t => {
  const f = fixture(t);
  for (const name of signatureMigrations) {
    const dir = 'server/prisma/migrations/' + name;
    mkdirSync(join(f.repo, dir), { recursive: true });
    writeFileSync(join(f.repo, dir, 'migration.sql'), readFileSync(new URL('../' + dir + '/migration.sql', import.meta.url)));
  }
  git(f.repo, 'add', '.');
  git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'signature migrations');
  fakePrismaStatus(f, { pendingNames: signatureMigrations });
  const result = spawnSync('bash', [script, 'snapshot', f.snapshot], {
    env: { ...fakePostgres(f), STUDIO_TARGET_SHA: git(f.repo, 'rev-parse', 'HEAD') }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Detected pending reviewed migration/);
  for (const db of ['studio', 'identity']) assert.ok(existsSync(join(f.snapshot, 'database', db + '.dump')));
  assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
});

for (const publicationMigration of [
  ...signatureMigrations,
  '20261206180000_collaborative_publication_baseline',
  '20261207100000_retain_publication_source_package',
]) {
  for (const mode of ['normal', 'manual', 'tampered', 'backup-failure']) {
    test(publicationMigration + ' reviewed rollout: ' + mode, { skip: !onLinux }, t => {
      const f = fixture(t);
      const dir = 'server/prisma/migrations/' + publicationMigration;
      mkdirSync(join(f.repo, dir), { recursive: true });
      const sql = readFileSync(new URL('../' + dir + '/migration.sql', import.meta.url), 'utf8');
      writeFileSync(join(f.repo, dir, 'migration.sql'), sql + (mode === 'tampered' ? '\\n-- changed bytes\\n' : ''));
      git(f.repo, 'add', '.');
      git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', 'publication migration');
      const target = git(f.repo, 'rev-parse', 'HEAD');
      fakePrismaStatus(f, { pendingNames: [publicationMigration] });
      const result = spawnSync('bash', [script, 'snapshot', f.snapshot], {
        env: { ...fakePostgres(f, mode === 'backup-failure'), STUDIO_TARGET_SHA: target,
          ...(mode === 'manual' ? { STUDIO_PREVIOUS_SHA: target } : {}) }, encoding: 'utf8',
      });
      if (mode === 'tampered' || mode === 'backup-failure') {
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, mode === 'tampered' ? /pinned reviewed blob/ : /backup blocked/i);
        assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
      } else {
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
        for (const db of ['studio', 'identity']) assert.ok(existsSync(join(f.snapshot, 'database', db + '.dump')));
      }
    });
  }
}

for (const [labelPrefix, migration] of [
  ['GitHub', '20261229090000_github_identity'],
  ['Social', '20261229110000_social_identity'],
]) {
  function identitySnapshot(t, { manual = false, tamper = false, failBackup = false, status = {} } = {}) {
    const f = fixture(t);
    const dir = 'server/prisma/identity/migrations/' + migration;
    mkdirSync(join(f.repo, dir), { recursive: true });
    const sql = readFileSync(new URL('../' + dir + '/migration.sql', import.meta.url), 'utf8');
    writeFileSync(join(f.repo, dir, 'migration.sql'), sql + (tamper ? '\n-- changed bytes\n' : ''));
    git(f.repo, 'add', '.');
    git(f.repo, '-c', 'user.email=ci@example.invalid', '-c', 'user.name=CI', 'commit', '-qm', migration);
    const target = git(f.repo, 'rev-parse', 'HEAD');
    fakePrismaStatus(f, {
      pending: false, identityPending: true, identityPendingNames: [migration], ...status,
    });
    const env = { ...fakePostgres(f, failBackup), STUDIO_TARGET_SHA: target };
    if (manual) env.STUDIO_PREVIOUS_SHA = target;
    const result = spawnSync('bash', [script, 'snapshot', f.snapshot], { env, encoding: 'utf8' });
    return { f, result };
  }

  for (const manual of [false, true]) {
    test(labelPrefix + ' Identity requires both backups ' + (manual ? 'after manual checkout' : 'on deploy'), { skip: !onLinux }, t => {
      const { f, result } = identitySnapshot(t, { manual });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      if (!manual) assert.match(result.stdout, /Pinned reviewed migration delta verified/);
      assert.match(result.stdout, /Detected pending reviewed migration/);
      const manifest = JSON.parse(readFileSync(join(f.snapshot, 'database/manifest.json'), 'utf8'));
      assert.deepEqual(manifest.archives.map(archive => archive.name), ['studio', 'identity']);
      assert.ok(existsSync(join(f.snapshot, 'snapshot-complete')));
    });
  }

  for (const [label, options, error] of [
    ['edited SQL without a Git delta', { manual: true, tamper: true }, /pinned reviewed blob/],
    ['failed backup', { failBackup: true }, /backup blocked/i],
    ['another pending Identity change', {
      status: { identityPendingNames: [migration, '20261229_unknown'] },
    }, /Pending database migration preflight failed/],
    ['Identity migration reported by Studio', {
      status: { pending: true, pendingNames: [migration], identityPending: false },
    }, /Pending database migration preflight failed/],
  ]) {
    test(labelPrefix + ' Identity blocks ' + label, { skip: !onLinux }, t => {
      const { f, result } = identitySnapshot(t, options);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, error);
      assert.equal(existsSync(join(f.snapshot, 'snapshot-complete')), false);
      assert.equal(readFileSync(join(f.repo, 'server/dist/server.js'), 'utf8'), 'previous compiled API');
    });
  }
}
