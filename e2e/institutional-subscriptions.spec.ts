import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const institutionId = 'c0d04160-754a-4bf1-9c2e-6fa8a95c521d';
const membershipId = 'a56d38c2-b9ac-4f82-b29a-f8d5fa66a77c';
const institution = { id: institutionId, name: 'Synthetic University', rorId: null, status: 'ACTIVE', memberCount: 1, apiCredentialCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

for (const { role, commercialAdminEnabled } of [{ role: 'OWNER', commercialAdminEnabled: true }, { role: 'ADMIN', commercialAdminEnabled: true }, { role: 'OWNER', commercialAdminEnabled: false }] as const) {
  test(`central ${role} subscription administration boundary (host enabled: ${commercialAdminEnabled})`, async ({ page }) => {
    await installMockStudioApi(page);
    let enabled = false;
    let subscription: { planCode: string; status: string; startsAt: string; endsAt: string } | null = null;
    let trialStartedAt: string | null = null;
    let trialEndsAt: string | null = null;
    const writes: string[] = [];
    let commercialReads = 0;
    let monthlyLimit: number | null = null;
    let billingProfile: Record<string, unknown> | null = null;
    let billingDraft: Record<string, unknown> | null = null;
    let billingRequests = 0;
    await page.route('**/api/central-admin/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const method = req.method();
      if (path.endsWith('/context')) return route.fulfill({ json: { centralAdmin: true, role, commercialAdminEnabled } });
      if (path.endsWith('/institutions')) return route.fulfill({ json: { institutions: [institution] } });
      if (path.endsWith('/subscription-overview')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        return route.fulfill({ json: { rows: [{ institutionId, name: institution.name, institutionActive: true, planCode: null, subscriptionStatus: null, notice: null, trialUsed: false, renewalPending: false }], nextCursor: null } });
      }
      if (path.endsWith('/admins')) return route.fulfill({ json: { admins: [] } });
      if (path.endsWith('/api-credentials')) return route.fulfill({ json: { credentials: [] } });
      if (path.endsWith('/audit')) return route.fulfill({ json: { events: [] } });
      if (path.endsWith('/subscription')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        if (method === 'PUT') { subscription = req.postDataJSON(); writes.push('subscription'); }
        return route.fulfill({ json: { subscription, trial: { available: !subscription && !trialStartedAt, startedAt: trialStartedAt, endsAt: trialEndsAt, durationDays: 30 } } });
      }
      if (path.endsWith('/trial')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        if (subscription || trialStartedAt) return route.fulfill({ status: 409, json: {} });
        trialStartedAt = '2026-12-03T12:00:00Z';
        trialEndsAt = '2027-01-02T12:00:00Z';
        subscription = { planCode: req.postDataJSON().planCode, status: 'trial', startsAt: trialStartedAt, endsAt: trialEndsAt };
        writes.push('trial');
        return route.fulfill({ status: 201, json: { subscription } });
      }
      if (path.endsWith('/renewal-request')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        return route.fulfill({ json: { request: null } });
      }
      if (path.endsWith('/billing')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        return route.fulfill({ json: { mode: 'draft-only', catalogueVersion: 'draft-2026-12-03', currency: 'EUR', catalogue: { journal: { monthly: 2900, yearly: 29000 }, publisher: { monthly: 7900, yearly: 79000 }, institutional: { monthly: 14900, yearly: 149000 } }, profile: billingProfile, drafts: billingDraft ? [billingDraft] : [] } });
      }
      if (path.endsWith('/billing/profile')) {
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        if (method === 'DELETE') { billingProfile = null; writes.push('billing-delete'); return route.fulfill({ status: 204 }); }
        billingProfile = req.postDataJSON();
        writes.push('billing-profile');
        return route.fulfill({ json: { profile: billingProfile } });
      }
      if (path.endsWith('/billing/drafts')) {
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        expect(req.postDataJSON()).toEqual({ planCode: 'publisher', billingInterval: 'yearly', periodStart: '2027-01-01' });
        billingRequests++;
        if (billingDraft) return route.fulfill({ json: { draft: billingDraft } });
        billingDraft = { ...req.postDataJSON(), id: 'draft-1', periodEnd: '2028-01-01', currency: 'EUR', amountMinor: 79000, catalogueVersion: 'draft-2026-12-03', createdAt: '2026-12-03T00:00:00Z' };
        writes.push('billing-draft');
        return route.fulfill({ status: 201, json: { draft: billingDraft } });
      }
      if (path.endsWith('/service-usage')) {
        commercialReads++;
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        const month = new URL(req.url()).searchParams.get('month');
        return route.fulfill({ json: { month, mode: 'advisory', meteringEnabled: true, metrics: [
          { metric: 'institutional-administration', total: '6', eligible: '2', ineligible: '3', unavailable: '1', limit: monthlyLimit, threshold: monthlyLimit === null ? 'unset' : monthlyLimit < 6 ? 'exceeded' : monthlyLimit === 6 ? 'reached' : 'below' },
          { metric: 'institutional-api', total: '0', eligible: '0', ineligible: '0', unavailable: '0', limit: null, threshold: 'unset' }
        ] } });
      }
      if (path.endsWith('/service-usage/limit')) {
        if (role !== 'OWNER') return route.fulfill({ status: 403, json: {} });
        expect(req.postDataJSON().metric).toBe('institutional-administration');
        monthlyLimit = req.postDataJSON().limit;
        writes.push(monthlyLimit === null ? 'clear-limit' : 'set-limit');
        return route.fulfill({ status: 204 });
      }
      if (path.endsWith('/service-invitations')) return route.fulfill({ json: { invitations: [], nextCursor: null } });
      if (path.endsWith('/service-members')) {
        commercialReads++;
        return route.fulfill({ json: { members: [{ membershipId, fullName: 'Synthetic Researcher', email: 'researcher@example.test', role: 'MEMBER', accountActive: true, enabled, eligible: enabled && subscription?.status === 'active' }], nextCursor: null } });
      }
      if (path.endsWith('/service-grants/' + membershipId)) {
        enabled = req.postDataJSON().enabled;
        writes.push(enabled ? 'approve' : 'revoke');
        return route.fulfill({ json: { grant: { membershipId, enabled } } });
      }
      return route.fallback();
    });
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
    const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
    await menu.getByRole('button', { name: 'Account', exact: true }).click();
    await menu.getByRole('tab', { name: /Central administration/i }).click();
    const panel = menu.getByRole('region', { name: 'Institutional subscription' });
    if (role !== 'OWNER' || !commercialAdminEnabled) {
      await expect(menu.getByText('Synthetic University', { exact: true }).first()).toBeVisible();
      await expect(panel).toHaveCount(0);
      await expect(menu.getByRole('region', { name: 'Subscription overview' })).toHaveCount(0);
      expect(commercialReads).toBe(0);
      return;
    }
    const overview = menu.getByRole('region', { name: 'Subscription overview' });
    await expect(overview.getByText('Synthetic University', { exact: true })).toBeVisible();
    await expect(panel.getByText('No subscription configured.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Save subscription' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Start free trial' })).toBeEnabled();
    await panel.getByLabel('Plan', { exact: true }).selectOption('publisher');
    page.on('dialog', dialog => void dialog.accept());
    await panel.getByRole('button', { name: 'Start free trial' }).click();
    await expect(panel.getByText('Trial already used:', { exact: false })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Start free trial' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Save subscription' })).toBeDisabled();
    await panel.getByLabel('Subscription status').selectOption('active');
    await panel.getByLabel('Starts (UTC)').fill('2026-12-01T00:00');
    await panel.getByLabel('Ends (UTC)').fill('2027-01-01T00:00');
    await panel.getByRole('button', { name: 'Save subscription' }).click();
    await expect(panel.getByText('Change saved and audited.')).toBeVisible();
    await panel.getByRole('button', { name: 'Reload subscription' }).click();
    await expect(panel.getByRole('button', { name: 'Start free trial' })).toBeDisabled();
    await panel.getByRole('button', { name: 'Approve service grant' }).click();
    await expect(panel.getByRole('button', { name: 'Revoke service grant' })).toBeVisible();
    await expect(panel.getByText('Grant enabled · Currently eligible')).toBeVisible();
    await panel.getByRole('button', { name: 'Revoke service grant' }).click();
    await expect(panel.getByRole('button', { name: 'Approve service grant' })).toBeVisible();
    const usage = panel.getByRole('region', { name: 'Monthly service usage' });
    await expect(usage.getByText('Observed requests: 6', { exact: true })).toBeVisible();
    const adminMetric = usage.getByRole('article').filter({ hasText: 'Institution administration' });
    await adminMetric.getByLabel('Monthly advisory limit').fill('5');
    await adminMetric.getByRole('button', { name: 'Save limit' }).click();
    await expect(adminMetric.getByText('Limit exceeded: 5', { exact: true })).toBeVisible();
    await adminMetric.getByRole('button', { name: 'Clear limit' }).click();
    await expect(adminMetric.getByText('No limit', { exact: true })).toBeVisible();
    await expect(adminMetric.getByText('Observed requests: 6', { exact: true })).toBeVisible();
    const billing = panel.getByRole('region', { name: 'Billing preparation' });
    await expect(billing.getByRole('button', { name: 'Create draft estimate' })).toBeDisabled();
    await billing.getByLabel('Legal name').fill('Synthetic University');
    await billing.getByLabel('Billing email').fill('billing@example.test');
    await billing.getByLabel('Country code (2 letters)').fill('HU');
    await billing.getByLabel('Postal code').fill('0000');
    await billing.getByLabel('City', { exact: true }).fill('Synthetic City');
    await billing.getByLabel('Address', { exact: true }).fill('Synthetic Address');
    await billing.getByRole('button', { name: 'Save billing profile' }).click();
    await expect(billing.getByRole('button', { name: 'Create draft estimate' })).toBeEnabled();
    await billing.getByLabel('Draft plan').selectOption('publisher');
    await billing.getByLabel('Billing interval').selectOption('yearly');
    await billing.getByLabel('Start date (UTC)').fill('2027-01-01');
    const beforeDraft = subscription;
    await billing.getByRole('button', { name: 'Create draft estimate' }).click();
    await expect(billing.getByRole('article')).toHaveCount(1);
    await expect(billing.getByRole('article').getByText('2027-01-01 — 2028-01-01 (Exclusive end)')).toBeVisible();
    await billing.getByRole('button', { name: 'Create draft estimate' }).click();
    await expect(billing.getByRole('article')).toHaveCount(1);
    await expect.poll(() => billingRequests).toBe(2);
    await expect(billing.getByRole('button', { name: 'Create draft estimate' })).toBeEnabled();
    expect(subscription).toEqual(beforeDraft);
    await billing.getByRole('button', { name: 'Delete billing profile' }).click();
    await expect(billing.getByRole('button', { name: 'Create draft estimate' })).toBeDisabled();
    expect(writes).toEqual(['trial', 'subscription', 'approve', 'revoke', 'set-limit', 'clear-limit', 'billing-profile', 'billing-draft', 'billing-delete']);
  });
}

test('unsubscribed user can explore every managed service without writes; scope stays institutional', async ({page})=>{
 await installMockStudioApi(page);
 let institutions: {institutionId:string;name:string;planCode:string|null;eligible:boolean;features:string[];subscriptionStatus?:string}[]=[];
 let writes=0,reads=0,fail=false,editorialCalls=0,pressCalls=0,assignmentCalls=0,issueCalls=0;
 await page.route('**/api/reviews/**',async route=>{assignmentCalls++;return route.fulfill({status:403,json:{}});});
 await page.route('**/api/publication/**',async route=>{issueCalls++;return route.fulfill({status:403,json:{}});});
 await page.route('**/api/publication/render/press',async route=>{pressCalls++;return route.fulfill({status:403,json:{}});});
 await page.route('**/api/native-editorial/**',async route=>{editorialCalls++;return route.fulfill({status:403,json:{}});});
 await page.route('**/api/subscriptions/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(req.method()!=='GET'){writes++;return route.fulfill({status:403,json:{}});}
  if(path.endsWith('/me')){reads++;return route.fulfill(fail?{status:503,json:{}}:{json:{mode:'advisory',personal:{plan:'personal',features:['authoring']},institutions}});}
  return route.fulfill({json:{invitations:[],nextCursor:null}});
 });
 await signInToStudio(page);
 await page.getByRole('button',{name:/^New OMI study/}).click();
 await page.getByRole('button',{name:'Manuscript menu',exact:true}).first().click();
 const menu=page.getByRole('dialog',{name:'Manuscript menu'});
 await menu.getByRole('button',{name:'Account',exact:true}).click();
 await menu.getByRole('tab',{name:/institutional/i}).click();
 const preview=menu.getByRole('region',{name:'Explore institutional services'});
 await expect(preview.locator('[data-service-feature]')).toHaveCount(8);
 await expect(preview.locator('[data-service-state="inactive"]')).toHaveCount(8);
 // React StrictMode replays mount effects in the development server used by
 // Playwright. Measure preview interactions after access has loaded instead
 // of assuming a production-only count for the initial mount requests.
 const initialAccessReads=reads;
 expect(initialAccessReads).toBeGreaterThan(0);
 const planFilter = preview.getByLabel('Show services included in');
 for (const [plan, count] of [['journal', 2], ['publisher', 4], ['institutional', 8], ['enterprise', 8], ['', 8]] as const) {
   await planFilter.selectOption(plan);
   await expect(preview.locator('[data-service-feature]')).toHaveCount(count);
   await expect(preview.locator('[data-service-state="inactive"]')).toHaveCount(count);
 }
 const editorial=preview.locator('[data-service-feature="managed-editorial"]');
 await editorial.locator(':scope > summary').click();
 await expect(editorial).toHaveAttribute('open','');
 await expect(editorial.getByText('Illustrative sample — not real institution data')).toBeVisible();
 const decision=editorial.locator('[data-service-workspace="editorial-decision"]');
 await expect(decision).toBeVisible();
 await expect(decision.getByText('Sample article',{exact:true})).toBeVisible();
 await expect(decision.locator('input[type=email]')).toBeDisabled();
 await expect(decision.locator('textarea')).toBeDisabled();
 await expect(decision.locator('button')).not.toHaveCount(0);
 // Only open the eight top-level service cards, not nested workflow-history details.
 const serviceCards=preview.locator('details[data-service-feature]');
 for(const card of await serviceCards.all()){
  if(await card.getAttribute('open')===null)await card.locator(':scope > summary').click();
  await expect(card).toHaveAttribute('open','');
 }
 const press=preview.locator('[data-service-workspace="prepress"]');
 await expect(press).toBeVisible();
 await expect(press.getByLabel('PDF/X target').and(press.locator('select'))).toHaveValue('pdfx-4');
 await expect(press.getByLabel('Printing condition / ICC').and(press.locator('select'))).toHaveValue('fogra51');
 await expect(press.getByLabel('Requested screening').and(press.locator('select'))).toHaveValue('am');
 await expect(press.getByRole('button',{name:'Prepare print preview'})).toBeDisabled();
 for(const field of await press.locator('input,select,button').all())await expect(field).toBeDisabled();
 const publisher=preview.locator('[data-service-workspace="publisher"]');
 await expect(publisher).toBeVisible();
 await expect(publisher.getByLabel('First PDF page')).toHaveCount(2);
 await expect(publisher.getByLabel('First PDF page').first()).toHaveValue('3');
 for(const field of await publisher.locator('input,button').all())await expect(field).toBeDisabled();
 const reporting=preview.locator('[data-service-workspace="assignment-reporting"]');
 await expect(reporting).toBeVisible();
 await expect(reporting.locator('.studio-language-preference')).toHaveCount(3);
 await expect(reporting.getByText('hu → en',{exact:true})).toBeVisible();
 await expect(reporting.getByRole('button',{name:'Export report'})).toBeDisabled();
 for(const button of await preview.getByRole('button').all())await expect(button).toBeDisabled();
 expect(writes).toBe(0);expect(reads).toBe(initialAccessReads);expect(editorialCalls).toBe(0);expect(pressCalls).toBe(0);expect(issueCalls).toBe(0);expect(assignmentCalls).toBe(0);
 institutions=[{institutionId,name:'Synthetic Journal',planCode:'journal',eligible:true,features:['managed-editorial','assignment-reporting'],subscriptionStatus:'trial'},{institutionId:membershipId,name:'Synthetic Publisher',planCode:'publisher',eligible:true,features:['managed-editorial','assignment-reporting','managed-prepress','publisher-workflows'],subscriptionStatus:'active'}];
 await menu.getByRole('button',{name:'Refresh service access'}).click();
 const select=preview.getByLabel('Institution for service status');
 await select.selectOption(institutionId);
 await expect(preview.locator('[data-service-state="trial"]')).toHaveCount(2);
 await expect(preview.locator('[data-service-state="higher-plan"]')).toHaveCount(6);
 await select.selectOption(membershipId);
 await expect(preview.locator('[data-service-state="active"]')).toHaveCount(4);
 await expect(preview.locator('[data-service-state="higher-plan"]')).toHaveCount(4);
 expect(reads).toBe(initialAccessReads+1);
 fail=true;await menu.getByRole('button',{name:'Refresh service access'}).click();
 await expect(preview.locator('[data-service-state="unavailable"]')).toHaveCount(8);
 expect(reads).toBe(initialAccessReads+2);
 expect(writes).toBe(0);expect(pressCalls).toBe(0);
});

test('complimentary central observation is visible only for the checked institution',async({page})=>{
 await installMockStudioApi(page);
 const features=['managed-editorial','assignment-reporting'];
 const institutions=[{institutionId,name:'Synthetic Journal',planCode:null,eligible:false,features:[]},{institutionId:membershipId,name:'Synthetic Other',planCode:null,eligible:false,features:[]}];
 let checks=0;
 let source:'present'|'unknown'|'none'='present';
 await page.route('**/api/subscriptions/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/me'))return route.fulfill({json:{mode:'advisory',centralObservationEnabled:true,personal:{plan:'personal',features:['authoring']},institutions}});
  if(path.endsWith('/central-observation')){checks++;expect(path).toContain(institutionId);return route.fulfill({json:{status:'eligible',features,...(source==='unknown'?{}:{complimentaryFeatures:source==='present'?features:[]})}});}
  return route.fulfill({json:{invitations:[],nextCursor:null}});
 });
 await signInToStudio(page);
 await page.getByRole('button',{name:/^New OMI study/}).click();
 await page.getByRole('button',{name:'Manuscript menu',exact:true}).first().click();
 const menu=page.getByRole('dialog',{name:'Manuscript menu'});
 await menu.getByRole('button',{name:'Account',exact:true}).click();
 await menu.getByRole('tab',{name:/institutional/i}).click();
 const preview=menu.getByRole('region',{name:'Explore institutional services'});
 const select=preview.getByLabel('Institution for service status');
 await select.selectOption(institutionId);
 await expect(preview.locator('[data-central-complimentary]')).toHaveCount(0);
 await menu.getByRole('article').filter({hasText:'Synthetic Journal'}).getByRole('button',{name:'Compare central access'}).click();
 await expect(preview.locator('[data-central-complimentary]')).toHaveCount(2);
 await expect(preview.locator('[data-service-state="inactive"]')).toHaveCount(8);
 await select.selectOption(membershipId);await expect(preview.locator('[data-central-complimentary]')).toHaveCount(0);
 await select.selectOption(institutionId);await expect(preview.locator('[data-central-complimentary]')).toHaveCount(2);
 await menu.getByRole('button',{name:'Refresh service access'}).click();
 await expect(preview.locator('[data-central-complimentary]')).toHaveCount(0);
 const compare=menu.getByRole('article').filter({hasText:'Synthetic Journal'}).getByRole('button',{name:'Compare central access'});
 source='unknown'; await compare.click();
 await expect(menu.locator('[data-central-source="unknown"]')).toBeVisible();
 await expect(preview.locator('[data-central-complimentary]')).toHaveCount(0);
 source='none'; await compare.click();
 await expect(menu.locator('[data-central-source="none"]')).toBeVisible();
 await expect(preview.locator('[data-central-complimentary]')).toHaveCount(0);
 expect(checks).toBe(3);
});
