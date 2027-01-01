#!/usr/bin/env node
// Check live Prisma migration state when an earlier manual checkout already
// moved the repository to the target commit without applying its migration.
// This is a fail-closed, read-only preflight. It must never print database URLs.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = process.argv[2] ? resolve(process.argv[2]) : '';
const approvedStudio = new Set([
  '20261231210000_hybrid_publication_signatures',
  '20261231225000_signature_preservation',
  '20261231233500_archive_renewal_schedule',
  '20270101013000_publication_signature_lifecycle',
  '20261207100000_retain_publication_source_package',
  '20261206180000_collaborative_publication_baseline',
  '20261109060000_android_closed_test_signups',
  '20261116110000_audit_retention_created_at_indexes',
  '20261116010000_add_editorial_production',
  '20261128040000_ojs_role_writeback',
  '20261128050000_translation_assignment_languages',
]);
const approvedIdentity = new Set([
  '20261128050000_translation_profile_languages',
  '20261203060000_expand_workflow_role_preference',
  '20261203070000_institution_service_subscriptions',
  '20261203080000_institution_service_invitations',
  '20261203090000_one_time_institution_trial',
  '20261203100000_institution_monthly_service_usage',
  '20261203110000_institution_billing_drafts',
  '20261203120000_institution_sandbox_payments',
  '20261203130000_institution_renewal_requests',
  '20261203140000_institution_expiry_notices',
  '20261229090000_github_identity',
  '20261229110000_social_identity',
]);
if (!root) {
  console.error('Usage: node reviewed-migration-status.mjs <repository-root>');
  process.exit(2);
}
const server = join(root, 'server');
const prisma = join(server, 'node_modules', '.bin', 'prisma');
if (!existsSync(prisma)) {
  console.error('Unable to verify migration state: Prisma CLI is not installed.');
  process.exit(1);
}

function status(config, approved, migrationsDir) {
  const result = spawnSync(prisma, ['migrate', 'status', '--config', config], {
    cwd: server,
    env: process.env,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 256 * 1024,
  });
  if (result.error) throw new Error('Prisma status check could not complete.');
  const output = (result.stdout || '') + '\n' + (result.stderr || '');
  if (result.status === 0 && /Database schema is up to date/i.test(output)) return 'applied';
  // Prisma's migration-status command returns nonzero if pending. Accept only
  // a nonempty subset of pinned, independently reviewed migrations for this database.
  const match = output.match(/Following migrations? have not yet been applied:\s*\r?\n([\s\S]*?)(?=\r?\n\s*To apply migrations|\r?\n\s*Run \S+|$)/i);
  if (result.status !== 0 && match) {
    const names = match[1].split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    if (names.length > 0 && names.every((name) => approved.has(name) &&
        existsSync(join(server, migrationsDir, name, 'migration.sql')))) return 'pending';
  }
  throw new Error('Migration status is unavailable, divergent or contains unreviewed changes.');
}

try {
  const studio = status('prisma.config.ts', approvedStudio, 'prisma/migrations');
  const identity = status('prisma.identity.config.ts', approvedIdentity, 'prisma/identity/migrations');
  process.stdout.write((studio === 'pending' || identity === 'pending' ? 'pending' : 'applied') + '\n');
} catch (error) {
  console.error('Reviewed migration preflight blocked: ' +
    (error instanceof Error ? error.message : 'unknown error'));
  process.exitCode = 1;
}
