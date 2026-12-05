import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { matchesWorkspaceHandoffScope } from '../src/workspace/workflowBoundary';
import { availableDirectWorkspaceRoutes } from '../src/workspace/unifiedMenu';
import { resolveWorkflowRole, workflowContextFromHandoff } from '../src/model/workflowRole';
import { assertReviewDocumentAccess } from '../server/src/services/reviewAccessPolicy';
import { matchesTranslationPair, validateAssignmentTranslation } from '../server/src/services/translationAssignmentPolicy';
import { personalFeatures, resolveInstitutionalServiceAccess } from '../server/src/services/subscriptionPolicy';

test('PKP handoff metadata and grants cannot follow an unrelated document or account', () => {
  const scope = { userId: 'alice', manuscriptId: 'article', tabId: 'tab-a' };
  assert.equal(matchesWorkspaceHandoffScope(scope, 'alice', 'article', 'tab-a', true), true);
  assert.equal(matchesWorkspaceHandoffScope(scope, 'alice', 'article', 'reopened-tab', true), false);
  assert.equal(matchesWorkspaceHandoffScope(scope, 'alice', 'article', '', true), false);
  assert.equal(matchesWorkspaceHandoffScope(scope, 'alice', 'other', 'tab-a', true), false);
  assert.equal(matchesWorkspaceHandoffScope(scope, 'bob', 'article', 'tab-a', true), false);
  assert.equal(matchesWorkspaceHandoffScope(scope, undefined, 'article', 'tab-a', true), false);
  assert.equal(matchesWorkspaceHandoffScope(scope, 'alice', 'article', 'tab-a', false), false);
  assert.equal(matchesWorkspaceHandoffScope(null, 'alice', 'article', 'tab-a', true), false);
});

test('verified external role overrides profile only within its manuscript; assignment route needs a grant context', () => {
  for (const source of ['ojs', 'omp'] as const) {
    const context = workflowContextFromHandoff('article', source, 'review');
    const role = resolveWorkflowRole('general', context, 'article');
    assert.equal(role.role, 'reviewer');
    const routes = availableDirectWorkspaceRoutes({ role: role.role, hasUser: true, hasAssignment: false });
    assert.ok(!routes.includes('assignments'));
    assert.ok(!routes.includes('publication'));
    assert.equal(resolveWorkflowRole('general', context, 'other').role, 'general');
    assert.deepEqual(availableDirectWorkspaceRoutes({ role: 'general', hasUser: false, hasAssignment: true }), []);
  }
});

test('actual server review policy denies scientific access on submission, but not open language tasks', () => {
  for (const write of [false, true]) {
    assert.throws(() => assertReviewDocumentAccess('SCIENTIFIC_REVIEW', 'SUBMITTED', write), { name: 'ForbiddenError' });
    for (const type of ['LANGUAGE_REVIEW', 'TRANSLATION']) {
      assert.doesNotThrow(() => assertReviewDocumentAccess(type, 'SUBMITTED', write));
      assert.throws(() => assertReviewDocumentAccess(type, 'COMPLETED', write), { name: 'ForbiddenError' });
    }
  }
  assert.throws(() => assertReviewDocumentAccess('SCIENTIFIC_REVIEW', 'INVITED', true), { name: 'ForbiddenError' });
});

test('server translation scope and mandatory metadata are not relaxed by workspace routing', () => {
  const pairs = [{ sourceLanguage: 'hu', targetLanguage: 'en' }];
  assert.equal(matchesTranslationPair(pairs, 'hu-HU', 'en-GB'), true);
  assert.equal(matchesTranslationPair(pairs, 'en', 'hu'), false);
  assert.equal(matchesTranslationPair(pairs, 'hu', 'de'), false);
  const assignment = { assignmentType: 'TRANSLATION', sourceLanguage: 'hu', targetLanguage: 'en',
    publicationLanguages: ['en'], reviewRevisionSnapshot: {
      translation: { sourceLanguage: 'hu', targetLanguage: 'en', title: 'Title', abstract: 'Abstract', keywords: ['term'], documentCompleted: false },
      blocks: [{ id: 'b1' }],
    } };
  assert.throws(() => validateAssignmentTranslation(assignment), /full manuscript/);
  assert.throws(() => validateAssignmentTranslation({ ...assignment, reviewRevisionSnapshot: { ...assignment.reviewRevisionSnapshot,
    translation: { ...assignment.reviewRevisionSnapshot.translation, keywords: [] } } }), /keywords/);
  assert.doesNotThrow(() => validateAssignmentTranslation({ ...assignment, publicationLanguages: ['hu'] }));
});

test('institutional catalogue eligibility does not authorize personal editing or replace resource checks', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  const input = { accountActive: true, institutionActive: true, explicitlyGranted: true,
    subscription: { planCode: 'institutional', status: 'active', startsAt: new Date('2026-12-01'), endsAt: new Date('2027-01-01') } };
  assert.equal(resolveInstitutionalServiceAccess(input, now).eligible, true);
  assert.equal(resolveInstitutionalServiceAccess({ ...input, explicitlyGranted: false }, now).eligible, false);
  assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: null }, now).eligible, false);
  assert.ok(personalFeatures.includes('personal-layout'));
  assert.ok(personalFeatures.includes('authoring'));
});

test('live normal menu uses scoped PKP metadata and review portal remains isolated', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const app = source('src/App.tsx');
  assert.match(app, /matchesWorkspaceHandoffScope\(handoffScope, menuUserId, activeManuscriptId, activeDesktopTabId, hasOpenDocument\)/);
  assert.match(app, /const ojsAssignment = handoffActive \? storedOjsAssignment : null/);
  assert.match(app, /const ojsContributors = handoffActive \? storedOjsContributors : \[\]/);
  assert.match(app, /if \(reviewMode\) return <ReviewPortal key=\{menuUserId\} \/>/);
  assert.match(app, /key=\{menuScopeKey \+ ':' \+ \(retainedDocumentRoute \? 'document' : activeMenuRoute \?\? 'legacy-menu'\)\}/);
  const review = source('src/components/ReviewPortal.tsx');
  assert.match(review, /<AssignmentStudioMenu/);
  assert.doesNotMatch(review, /<AppLayout|<WorkspaceSwitcher|<StudioMenuWithHelp/);
  const routes = source('server/src/routes/reviewManuscriptRoutes.ts');
  assert.match(routes, /reviewManuscriptRouter.use\(requireSession\)/);
  const service = source('server/src/services/reviewManuscriptService.ts');
  assert.match(service, /sanitizeReviewManuscript\(assignment.manuscriptSnapshot, assignment.assignmentType !== 'SCIENTIFIC_REVIEW'\)/);
  assert.match(service, /assertReviewDocumentAccess\(assignment.assignmentType, assignment.status, true\)/);
  const modules = source('server/src/middleware/requireModuleCapability.ts');
  assert.match(modules, /MODULE_DISABLED_BY_INSTALLATION/);
  assert.match(modules, /MODULE_NOT_ACTIVE/);
});
