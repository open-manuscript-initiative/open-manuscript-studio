import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const head = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const oid = 'c'.repeat(40);
const token = 'example_access_token';
const sql = 'SELECT 19 AS Total';
async function project(page: Page, privateRepository = false) {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New project/ }).click();
  const form = page.locator('.omi-project-form');
  await form.getByLabel('Project name').fill('Census');
  await form.getByLabel('Initial notes').fill('Private project notes');
  await form.getByLabel('First code block').selectOption('sql');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  const state = {
    head, files: new Map([['main.sql', Buffer.from(sql)], ['test.py', Buffer.from('print("remote")')]]),
    writes: [] as { path: string; contents: string }[][],
  };
  await page.route('https://api.github.com/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/repos/team/census', '');
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const files = [...state.files].map(([path, bytes], index) => ({
      path, mode: '100644', type: 'blob', sha: String(index + 1).repeat(40), size: bytes.length,
    }));
    const file = files.find(item => path === '/git/blobs/' + item.sha);
    let json;
    if (path === '') json = { id: 8, full_name: 'team/census', default_branch: 'work/code', private: privateRepository };
    else if (path === '/commits') {
      const query = new URL(req.url()).searchParams;
      expect(query.get('sha')).toBe(head);
      expect(query.get('path')).toBe('main.sql');
      json = [{ sha: head, commit: { author: { name: 'Researcher', date: '2026-09-01T10:00:00Z' }, message: 'Previous census' } }];
    }
    else if (path === '/branches') json = [{ name: 'work/code' }];
    else if (path === '/git/ref/heads/work/code') json = { object: { sha: state.head, type: 'commit' }, node_id: 'REF', ref: 'refs/heads/work/code' };
    else if (path === '/git/commits/' + state.head) json = { sha: state.head, tree: { sha: tree } };
    else if (path === '/git/trees/' + tree) json = { sha: tree, truncated: false, tree: files };
    else if (file) json = { ...file, encoding: 'base64', content: state.files.get(file.path)!.toString('base64') };
    else if (path === '/graphql') {
      expect(req.headers().authorization).toBe('Bearer ' + token);
      const input = req.postDataJSON().variables.input;
      expect(input.expectedHeadOid).toBe(state.head);
      expect(input.branch).toEqual({ id: 'REF' });
      state.writes.push(input.fileChanges.additions);
      for (const item of input.fileChanges.additions) state.files.set(item.path, Buffer.from(item.contents, 'base64'));
      state.head = oid;
      json = { data: { createCommitOnBranch: { commit: { oid } } } };
    } else throw new Error(path);
    await route.fulfill({ json, headers });
  });
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  const modal = page.getByRole('dialog', { name: 'Project on GitHub' });
  const button = (name: string) => modal.getByRole('button', { name, exact: true });
  async function connect(auth = true) {
    await toolbar.getByRole('button', { name: 'GitHub' }).click();
    await modal.getByLabel('Existing GitHub repository').fill('https://github.com/team/census');
    if (auth) await modal.getByLabel('Personal access token').fill(token);
    await button('Connect').click();
    await button('Load files').click();
    await expect(button('Source files')).toBeVisible();
  }
  return { state, connect, toolbar, modal, button };
}

test('GitHub imports selected sources without executing them and retains linked results', async ({ page }) => {
  const { state, connect, toolbar, modal, button } = await project(page);
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  const code = page.getByRole('dialog', { name: 'Code editor' });
  await code.locator('.cm-content').click();
  await page.keyboard.insertText('SELECT 12 AS Total');
  await code.getByRole('button', { name: 'Run locally' }).click();
  await code.getByRole('button', { name: 'Insert code and table' }).click();
  await connect(false);
  await modal.getByLabel(/main.sql/).check();
  await modal.getByLabel(/test.py/).check();
  await button('Compare selection (2)').click();
  await expect(modal.locator('mark').first()).toHaveText('2');
  await expect(button('Commit to GitHub')).toHaveCount(0);
  await modal.getByLabel(/I reviewed/).check();
  await button('Apply to project').click();
  await expect(modal.getByRole('status')).toContainText('Sources updated');
  await button('Close').click();
  await expect(toolbar.locator('option')).toHaveText(['1 · main.sql', '2 · test.py']);
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor.locator('pre code.language-sql')).toContainText(sql);
  await expect(editor.locator('.omi-visual-block--table td textarea').first()).toHaveValue('12');
  await expect(editor.locator('.omi-linked-status').first()).toContainText(/out of date/i);
  expect(state.writes).toEqual([]);
});

test('GitHub refuses stale writes and commits only reviewed source files on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { state, connect, toolbar, modal, button } = await project(page);
  await connect();
  await expect(modal.getByText(/Anyone can read/)).toBeVisible();
  await modal.getByLabel(/Remember this repository/).check();
  for (const changed of [true, false]) {
    await modal.getByLabel(/main.sql/).check();
    await button('Compare selection (1)').click();
    await expect(button('Commit to GitHub')).toBeDisabled();
    await modal.getByLabel(/I reviewed/).check();
    await modal.getByLabel('Commit message').fill('Change SQL');
    expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (changed) state.head = 'e'.repeat(40);
    await button('Commit to GitHub').click();
    if (changed) {
      await expect(modal.getByRole('alert')).toContainText('target changed');
      expect(state.writes).toEqual([]);
      await button('Load files').click();
    }
  }
  await expect(modal.getByRole('link')).toHaveAttribute('href', 'https://github.com/team/census/commit/' + oid);
  expect(state.writes).toEqual([[{ path: 'main.sql', contents: '' }]]);
  await button('Close').click();
  await toolbar.getByRole('button', { name: 'GitHub' }).click();
  await expect(modal.getByLabel('Personal access token')).toHaveValue('');
  await expect(modal.getByLabel('Existing GitHub repository')).toHaveValue('team/census');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(token);
});

test('GitHub refuses a full project upload to a public repository', async ({ page }) => {
  const { state, connect, modal, button } = await project(page);
  await connect();
  await button('Full project (.omi)').click();
  await expect(modal.getByRole('alert')).toContainText('private repository');
  await expect(button('Prepare backup')).toBeDisabled();
  expect(state.writes).toEqual([]);
});

test('GitHub full backup requires separate consent and downloads a verified OMI copy', async ({ page }) => {
  const { state, connect, modal, button } = await project(page, true);
  await connect();
  await modal.getByLabel(/main.sql/).check();
  await button('Full project (.omi)').click();
  await button('Prepare backup').click();
  await modal.getByLabel('Commit message').fill('Archive');
  await expect(button('Commit to GitHub')).toBeDisabled();
  expect(state.writes).toEqual([]);
  await modal.getByLabel(/I approve sending/).check();
  await button('Commit to GitHub').click();
  await expect(modal.getByRole('link')).toContainText('Saved to GitHub');
  expect(state.writes[0].map(file => file.path)).toEqual(['project.omi']);
  const bytes = state.files.get('project.omi')!;
  expect(bytes.includes('Private project notes')).toBe(true);
  expect(bytes.includes(token)).toBe(false);
  await button('Load files').click();
  await button('Full project (.omi)').click();
  const ready = page.waitForEvent('download');
  await button('Download project').click();
  expect((await ready).suggestedFilename()).toBe('project.omi');
  expect(state.writes).toHaveLength(1);
});

test('manual resolution is applied locally, resets confirmation and needs a fresh review for push', async ({ page }) => {
  const { state, connect, modal, button } = await project(page);
  await connect();
  await modal.getByLabel(/main.sql/).check();
  await button('Compare selection (1)').click();
  await button('Resolve differences').click();
  await modal.getByLabel(/I reviewed/).check();
  await modal.getByLabel(/Combined source/).fill('SELECT 42 AS Total');
  await expect(button('Apply to project')).toBeDisabled();
  await expect(button('Commit to GitHub')).toHaveCount(0);
  await modal.getByLabel(/I reviewed/).check();
  await button('Apply to project').click();
  await expect(modal.getByRole('status')).toContainText('Sources updated');
  await button('Close').click();
  await expect(page.locator('.omi-continuous-tiptap-editor pre code').first()).toContainText('SELECT 42');
  expect(state.writes).toEqual([]);
});

test('GitHub branch and pull creation use reviewed heads and explicit separate actions', async ({ page }) => {
  const { connect, modal, button } = await project(page);
  const calls: unknown[] = [];
  await page.route('https://api.github.com/repos/team/census/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/repos/team/census', '');
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/git/refs' || path === '/pulls') {
      calls.push(req.postDataJSON());
      return route.fulfill({ headers, json: path === '/git/refs'
        ? { ref: 'refs/heads/feature', object: { sha: head } }
        : { number: 7, head: { ref: 'feature' }, base: { ref: 'work/code' } } });
    }
    if (path === '/git/ref/heads/feature') return route.fulfill({ headers,
      json: { object: { sha: oid, type: 'commit' }, node_id: 'NEW', ref: 'refs/heads/feature' } });
    if (path === '/git/commits/' + oid) return route.fulfill({ headers, json: { sha: oid, tree: { sha: tree } } });
    return route.fallback();
  });
  await connect();
  await modal.getByText('Branches and pull requests', { exact: true }).click();
  await modal.getByLabel('New branch name').fill('feature');
  await button('Create branch').click();
  await expect(modal.getByRole('status')).toContainText('Branch created');
  expect(calls).toEqual([{ ref: 'refs/heads/feature', sha: head }]);
  await button('Load files').click();
  await modal.getByText('Branches and pull requests', { exact: true }).click();
  await modal.getByLabel('Pull request title').fill('New analysis');
  await button('Open pull request').click();
  await expect(modal.getByRole('link')).toHaveAttribute('href', 'https://github.com/team/census/pull/7');
  expect(calls[1]).toEqual({ base: 'work/code', head: 'feature', title: 'New analysis' });
});

test('chosen project folder scopes GitHub review and keeps imported paths', async ({ page }) => {
  const { connect, modal, button, toolbar } = await project(page);
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  const code = page.getByRole('dialog', { name: 'Code editor' });
  await code.getByLabel('File name').fill('db/main.sql');
  await code.locator('.cm-content').click();
  await page.keyboard.insertText('SELECT 5');
  await code.getByRole('button', { name: 'Update code block' }).click();
  await connect(false);
  await modal.getByLabel('Project folder').selectOption('db');
  await button('Load files').click();
  await modal.getByLabel(/test.py/).check();
  await button('Compare selection (1)').click();
  await modal.getByLabel(/I reviewed/).check();
  await button('Apply to project').click();
  await expect(modal.getByRole('status')).toContainText('Sources updated');
  await button('Close').click();
  await expect(toolbar.locator('option')).toHaveText(['1 · db/main.sql', '2 · db/test.py']);
});

async function mergeFixture(page: Page) {
  const ui = await project(page);
  const ancestor = 'd'.repeat(40);
  const nextTree = 'f'.repeat(40);
  const merged = '9'.repeat(40);
  const commits = [head, ancestor, oid];
  const blobs = ['10\nshared\nours\nend\n', '10\nshared\noriginal\nend\n', '20\nshared\ntheirs\nend\n'];
  const trees = ['4', '5', '6'].map(n => n.repeat(40));
  const sha = ['1', '2', '3'].map(n => n.repeat(40));
  const calls: string[] = [];
  const fixture = { changed: false, truncated: false, moveAfterCommit: false };
  await page.route('https://api.github.com/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/repos/team/census', '');
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'GET, POST, PATCH' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const blob = sha.indexOf(path.split('/').at(-1)!);
    const commit = commits.indexOf(path.split('/').at(-1)!);
    const t = trees.indexOf(path.split('/').at(-1)!);
    const json = (data: unknown) => route.fulfill({ json: data, headers });
    if (!path) return json({ id: 8, full_name: 'team/census', default_branch: 'main', private: false });
    if (path === '/branches') return json([{ name: 'main' }, { name: 'work/code' }]);
    if (path === '/git/ref/heads/main') return json({ object: { sha: fixture.changed ? merged : oid, type: 'commit' },
      node_id: 'MAIN', ref: 'refs/heads/main' });
    if (path === '/compare/' + head + '...' + oid) return json({ base_commit: { sha: head }, merge_base_commit: { sha: ancestor } });
    if (commit >= 0) return json({ sha: commits[commit], tree: { sha: trees[commit] } });
    if (t >= 0) return json({ sha: trees[t], truncated: fixture.truncated && t === 2,
      tree: [{ type: 'blob', mode: '100644', path: 'main.sql', sha: sha[t], size: blobs[t]!.length }] });
    if (blob >= 0) return json({ sha: sha[blob], size: blobs[blob]!.length, encoding: 'base64',
      content: Buffer.from(blobs[blob]!).toString('base64') });
    if (req.method() === 'GET') return route.fallback();
    calls.push(path);
    expect(req.headers().authorization).toBe('Bearer ' + token);
    if (path === '/git/trees') {
      expect(req.postDataJSON()).toEqual({ base_tree: trees[0], tree: [
        { path: 'main.sql', mode: '100644', type: 'blob', content: '20\nshared\ncombined\nend\n' },
      ] });
      return json({ sha: nextTree });
    }
    if (path === '/git/commits') {
      expect(req.postDataJSON()).toEqual({ message: 'Integrate', tree: nextTree, parents: [head, oid] });
      if (fixture.moveAfterCommit) fixture.changed = true;
      return json({ sha: merged, tree: { sha: nextTree }, parents: [{ sha: head }, { sha: oid }] });
    }
    expect(req.method()).toBe('PATCH');
    expect(path).toBe('/git/refs/heads/work/code');
    expect(req.postDataJSON()).toEqual({ sha: merged, force: false });
    return json({ ref: 'refs/heads/work/code', object: { sha: merged } });
  });
  await ui.connect();
  const { modal, button } = ui;
  await modal.getByLabel('Branch', { exact: true }).fill('work/code');
  await button('Load files').click();
  await modal.getByText('Branches and pull requests', { exact: true }).click();
  const compare = () => button('Review branch conflicts · main → work/code').click();
  async function resolve() {
    await compare();
    const approve = modal.getByLabel(/I approve the combined/);
    await expect(approve).toBeDisabled();
    await expect(modal).toContainText('Unresolved conflicts · 1 / 1');
    await button('Use version · work/code').click();
    await modal.getByLabel('Commit message').fill('Integrate');
    await approve.check();
    await modal.getByLabel(/Resolved lines/).fill('combined');
    await expect(approve).not.toBeChecked();
    await approve.check();
    expect(calls).toEqual([]);
    await button('Save merge commit · work/code').click();
  }
  return { ...ui, compare, resolve, fixture, calls, merged };
}

test('three-way review preserves independent edits and updates only the work branch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { resolve, modal, calls, merged } = await mergeFixture(page);
  await resolve();
  await expect(modal.getByRole('link')).toHaveAttribute('href', 'https://github.com/team/census/commit/' + merged);
  expect(calls).toEqual(['/git/trees', '/git/commits', '/git/refs/heads/work/code']);
});

test('three-way review blocks a partial tree and refuses to advance after a concurrent target update', async ({ page }) => {
  const { resolve, compare, modal, calls, fixture } = await mergeFixture(page);
  fixture.truncated = true;
  await compare();
  await expect(modal.getByRole('alert')).toBeVisible();
  expect(calls).toEqual([]);
  fixture.truncated = false;
  fixture.moveAfterCommit = true;
  await resolve();
  await expect(modal.getByRole('alert')).toContainText('target changed');
  expect(calls).toEqual(['/git/trees', '/git/commits']);
});

test('file history and partial commit preserve unchecked remote lines without editing the project', async ({ page }) => {
  const { state, connect, toolbar, modal, button } = await project(page);
  state.files.set('main.sql', Buffer.from('\uFEFFSELECT 5 AS Total\r\n-- remote\r\n'));
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.locator('.cm-content').press('Control+a');
  await page.keyboard.insertText('SELECT 42 AS Total\n-- local\n');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await connect();
  await modal.getByLabel(/main.sql/).check();
  await button('Compare selection (1)').click();
  await button('File history · main.sql').click();
  await expect(modal.getByRole('link', { name: /Previous census/ })).toHaveAttribute('href', 'https://github.com/team/census/commit/' + head);
  await modal.getByText(/Select lines for commit/).click();
  const approval = modal.getByLabel(/I reviewed/);
  await approval.check();
  await modal.locator('.github-lines input').nth(1).uncheck();
  await expect(approval).not.toBeChecked();
  await expect(button('Apply to project')).toHaveCount(0);
  await approval.check();
  await modal.getByLabel('Commit message').fill('Only the total');
  await button('Commit to GitHub').click();
  await expect(modal.getByRole('link')).toHaveAttribute('href', 'https://github.com/team/census/commit/' + oid);
  expect(state.files.get('main.sql')!.toString()).toBe('\uFEFFSELECT 42 AS Total\r\n-- remote\r\n');
  await button('Close').click();
  await expect(page.locator('.omi-continuous-tiptap-editor').first().locator('pre code').first()).toContainText('-- local');
});
