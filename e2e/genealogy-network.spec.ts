import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const gedcom = `0 HEAD
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME János /Varga/
1 BIRT
2 DATE ABT 1620
2 PLAC Sárospatak
0 @I2@ INDI
1 NAME Judit /Balogh/
0 @I3@ INDI
1 NAME Anna /Varga/
1 FAMC @F1@
2 PEDI birth
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
0 TRLR
`;
for (const width of [1440, 390]) {
  test(`editable GEDCOM, shared views and durable backups at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installMockStudioApi(page);
    await page.route('**/api/v1/modules/**', (route) =>
      route.fulfill({
        json: {
          workspaceId: 'default',
          revision: 1,
          enabledModuleIds: [
            'org.omi.genealogy',
            'org.omi.relationship-networks',
          ],
          activeModuleIds: [
            'org.omi.genealogy',
            'org.omi.relationship-networks',
          ],
        },
      }),
    );
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page
      .getByRole('button', { name: 'Manuscript menu', exact: true })
      .click();
    await page.locator('[data-modules-navigation="true"]').click();
    let tree = page.getByRole('region', { name: 'Family tree', exact: true });
    let network = page.getByRole('region', {
      name: 'Relationship network',
      exact: true,
    });
    await expect(
      tree.getByText('Saved on this device', { exact: true }),
    ).toBeVisible();
    await tree
      .getByLabel('Import GEDCOM / JSON', { exact: true })
      .setInputFiles({
        name: 'synthetic-family.ged',
        mimeType: 'text/plain',
        buffer: Buffer.from(gedcom),
      });
    await expect(
      tree.getByRole('heading', { name: /Import preview/ }),
    ).toBeVisible();
    await expect(tree.locator('.genealogy-node')).toHaveCount(0);
    await tree
      .getByRole('button', { name: 'Add to this project', exact: true })
      .click();
    await expect(tree.locator('.genealogy-node')).toHaveCount(3);
    await expect(network.locator('.genealogy-node')).toHaveCount(3);
    await expect(tree.getByLabel('Birth date', { exact: true })).toHaveValue(
      'ABT 1620',
    );
    await tree
      .getByLabel('Display name', { exact: true })
      .fill('János Varga edited');
    await tree.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      network
        .locator('.genealogy-node')
        .filter({ hasText: 'János Varga edited' }),
    ).toHaveCount(1);
    await tree
      .getByRole('button', { name: 'Add relationship', exact: true })
      .click();
    const relation = tree.locator('form').last();
    await relation
      .getByRole('combobox', { name: 'From / parent', exact: true })
      .selectOption({ label: 'Anna Varga' });
    await relation
      .getByRole('combobox', { name: 'To / child', exact: true })
      .selectOption({ label: 'János Varga edited' });
    await relation.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(tree.getByRole('alert')).toContainText('their own ancestor');
    await relation.getByRole('button', { name: 'Cancel', exact: true }).click();
    const node = tree
      .locator('.genealogy-node')
      .filter({ hasText: 'János Varga edited' });
    await node.scrollIntoViewIfNeeded();
    const before = await node.getAttribute('transform');
    const box = await node.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2 + 30,
      box!.y + box!.height / 2 + 18,
      { steps: 5 },
    );
    await page.mouse.up();
    await expect(node).not.toHaveAttribute('transform', before!);
    await tree
      .getByRole('button', {
        name: 'Insert diagram into manuscript',
        exact: true,
      })
      .click();
    const review = tree.getByRole('region', { name: 'Review diagram and source', exact: true });
    await expect(review.getByRole('img')).toBeVisible();
    await expect(review.getByRole('button', { name: 'Confirm diagram insertion', exact: true })).toBeDisabled();
    const source = review.getByRole('textbox', { name: 'Source / archive reference', exact: true });
    await expect(source).toHaveValue('synthetic-family.ged');
    await source.fill('Synthetic GEDCOM dataset');
    await review.getByRole('checkbox', { name: 'I reviewed this exact diagram and its source or own-work declaration.', exact: true }).check();
    await review.getByRole('button', { name: 'Confirm diagram insertion', exact: true }).click();
    await expect(
      tree.getByText('Diagram inserted.', { exact: true }),
    ).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await tree
      .getByRole('button', { name: 'Export editable JSON', exact: true })
      .click();
    const download = await downloadPromise;
    const data = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(data.nodes).toHaveLength(3);
    expect(data.edges).toHaveLength(3);
    expect(data.nodes[0].treePosition).toBeDefined();
    const projectDownload = page.waitForEvent('download');
    await tree.getByRole('button', { name: 'Save portable project file', exact: true }).click();
    const portable = JSON.parse(await readFile((await (await projectDownload).path())!, 'utf8'));
    expect(portable.format).toBe('omi-research-project');
    expect(portable.version).toBe('0.1.0');
    const importedId = 'urn:uuid:ef10f88e-d122-4793-af86-8bb3e54e8f38';
    portable.projectId = importedId;
    portable.resources[0].inline.projectId = importedId;
    portable.resources.push({ resourceId: 'urn:example:opaque', resourceType: 'org.example.future', schemaVersion: '2', mediaType: 'application/json', inline: { preserve: 'Synthetic opaque data' } });
    await tree.getByLabel('Import GEDCOM / JSON', { exact: true }).setInputFiles({ name: 'project.omiproject.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(portable)) });
    await expect(tree.getByRole('button', { name: 'Open as project', exact: true })).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await tree.getByRole('button', { name: 'Open as project', exact: true }).click();
    await expect(tree.getByRole('heading', { name: /Import preview/ })).toHaveCount(0);
    await expect(tree.getByText('Saved on this device', { exact: true })).toBeVisible();
    expect(
      Buffer.from(data.imports[0].originalBase64, 'base64').toString('utf8'),
    ).toBe(gedcom);
    // SPEC-360 reviewed export: start with no implicit selection, preview the
    // exact public bytes, require approval and invalidate on selection change.
    const publication = tree.locator('.research-publication');
    await publication.getByRole('button', { name: 'Prepare public export', exact: true }).click();
    const prepare = publication.getByRole('button', { name: 'Preview exact output', exact: true });
    await expect(prepare).toBeDisabled();
    await publication.getByText('Offline source check', { exact: true }).click();
    const snapshot = publication.getByRole('button', { name: 'Save private review source', exact: true });
    page.once('dialog', dialog => dialog.dismiss());
    await snapshot.click();
    await expect(publication.getByRole('status')).toHaveCount(0);
    const fingerprint = publication.getByRole('button', { name: 'Save private source fingerprint', exact: true });
    page.once('dialog', dialog => dialog.dismiss());
    await fingerprint.click();
    await expect(publication.getByRole('status')).toHaveCount(0);
    page.once('dialog', dialog => dialog.accept());
    const fingerprintDownload = page.waitForEvent('download');
    await fingerprint.click();
    const downloaded = await fingerprintDownload;
    expect(downloaded.suggestedFilename()).toBe('PRIVATE-source-fingerprint.json');
    const fingerprintBytes = await readFile((await downloaded.path())!);
    page.once('dialog', dialog => dialog.accept());
    const sourceDownload = page.waitForEvent('download');
    await snapshot.click();
    const sourceFile = await sourceDownload;
    expect(sourceFile.suggestedFilename()).toBe('PRIVATE-current-source.json');
    const sourceBytes = await readFile((await sourceFile.path())!);
    expect(sourceBytes.toString('utf8')).toContain('Synthetic opaque data');
    await expect(prepare).toBeDisabled();
    const fingerprintFile = publication.getByLabel('Private source fingerprint (JSON)', { exact: true });
    const checkSource = publication.getByRole('button', { name: 'Check fingerprint against current source', exact: true });
    const compact = { name: 'fingerprint.json', mimeType: 'application/json', buffer: fingerprintBytes };
    await expect(checkSource).toBeDisabled();
    await fingerprintFile.setInputFiles({ ...compact, buffer: Buffer.from('{"private":"WITHHELD"}') });
    await checkSource.click();
    await expect(publication.getByRole('alert')).toContainText('not a supported source fingerprint');
    await expect(publication.getByRole('alert')).not.toContainText('WITHHELD');
    await fingerprintFile.setInputFiles(compact);
    await checkSource.click();
    await expect(publication.getByRole('status')).toContainText('only the source');
    await expect(publication.getByRole('button', { name: 'Start a new review with this selection' })).toHaveCount(0);
    await expect(prepare).toBeDisabled();
    await expect(publication.locator('pre')).toHaveCount(0);
    await publication.getByText('Offline source check', { exact: true }).click();
    await publication.getByRole('checkbox', { name: 'János Varga edited', exact: true }).check();
    await publication.getByRole('checkbox', { name: 'Include label in public output: János Varga edited', exact: true }).check();
    await prepare.click();
    const saveApproved = publication.getByRole('button', { name: 'Save approved public JSON', exact: true });
    const exactOutput = publication.locator('pre');
    await expect(exactOutput).toBeVisible();
    await expect(saveApproved).toBeDisabled();
    const projected = (await exactOutput.textContent())!;
    expect(JSON.parse(projected)).toEqual({ format: 'omi-public-project-resource', version: '0.1.0',
      projection: { kind: 'graph', nodes: [{ id: 'n1', kind: 'person', label: 'János Varga edited' }], edges: [] } });
    expect(projected).not.toContain('Synthetic opaque data');
    expect(projected).not.toContain('synthetic-family.ged');
    await publication.getByRole('checkbox', { name: 'I reviewed this exact output, including identifying data, and approve it for public release.', exact: true }).check();
    const publishedFile = page.waitForEvent('download');
    await saveApproved.click();
    const publicBytes = await readFile((await (await publishedFile).path())!);
    expect(publicBytes.toString('utf8')).toBe(projected);
    const privateDownload = page.waitForEvent('download');
    page.once('dialog', dialog => dialog.accept());
    await publication.getByRole('button', { name: 'Save private review evidence', exact: true }).click();
    const privateBytes = await readFile((await (await privateDownload).path())!);
    const sourceText = JSON.parse(privateBytes.toString('utf8')).sourceText;
    expect(sourceBytes.equals(Buffer.from(sourceText, 'utf8'))).toBe(true);
    expect(fingerprintBytes.toString('utf8')).toBe(JSON.stringify({
      format: 'omi-private-source-fingerprint', version: '0.1.0',
      sourceBytes: Buffer.byteLength(sourceText), sourceSha256: createHash('sha256').update(sourceText).digest('hex'),
    }));
    await publication.getByRole('checkbox', { name: 'Anna Varga', exact: true }).check();
    await expect(exactOutput).toHaveCount(0);
    await expect(saveApproved).toHaveCount(0);
    await prepare.click();
    await expect(exactOutput).toBeVisible();
    await publication.getByRole('checkbox', { name: 'I reviewed this exact output, including identifying data, and approve it for public release.', exact: true }).check();
    await publication.getByRole('button', { name: 'Close review', exact: true }).click();
    const verify = publication.getByRole('button', { name: 'Verify saved export', exact: true });
    await verify.click();
    const compare = publication.getByRole('button', { name: 'Compare with current project', exact: true });
    const output = publication.getByLabel('Public JSON file', { exact: true });
    const evidence = publication.getByLabel('Private review evidence (JSON)', { exact: true });
    const publicInput = { name: 'public.json', mimeType: 'application/json', buffer: publicBytes };
    const privateInput = { name: 'private.json', mimeType: 'application/json', buffer: privateBytes };
    await output.setInputFiles(publicInput);
    await expect(compare).toBeDisabled();
    await evidence.setInputFiles(privateInput);
    await compare.click();
    await expect(publication.getByRole('status')).toContainText('matches the recorded selection');
    await expect(publication).not.toContainText('Synthetic opaque data');
    await expect(saveApproved).toHaveCount(0);
    const reuseSelection = publication.getByRole('button', { name: 'Start a new review with this selection', exact: true });
    await expect(reuseSelection).toBeVisible();
    const requireFingerprint = publication.getByRole('checkbox', { name: 'Also require a matching source fingerprint' });
    await requireFingerprint.check();
    await expect(reuseSelection).toHaveCount(0);
    await expect(compare).toBeDisabled();
    await fingerprintFile.setInputFiles({ ...compact, buffer: Buffer.concat([fingerprintBytes, Buffer.from(' ')]) });
    await compare.click();
    await expect(publication.getByRole('alert')).toContainText('different formatting');
    const changed = JSON.parse(fingerprintBytes.toString('utf8'));
    changed.sourceSha256 = '0'.repeat(64);
    await fingerprintFile.setInputFiles({ ...compact, buffer: Buffer.from(JSON.stringify(changed)) });
    await compare.click();
    await expect(publication.getByRole('alert')).toContainText('same byte count');
    changed.sourceBytes++;
    await fingerprintFile.setInputFiles({ ...compact, buffer: Buffer.from(JSON.stringify(changed)) });
    await compare.click();
    await expect(publication.getByRole('alert')).toContainText('byte count differs');
    await expect(reuseSelection).toHaveCount(0);
    await fingerprintFile.setInputFiles(compact);
    await compare.click();
    await expect(publication.getByRole('status')).toContainText('fingerprint also matches');
    await expect(reuseSelection).toBeVisible();
    await requireFingerprint.uncheck();
    await expect(reuseSelection).toHaveCount(0);
    await requireFingerprint.check();
    await expect(compare).toBeDisabled();
    await fingerprintFile.setInputFiles(compact);
    await output.setInputFiles({ ...publicInput, buffer: Buffer.concat([publicBytes, Buffer.from('\n')]) });
    await expect(publication.getByRole('status')).toHaveCount(0);
    await compare.click();
    await expect(publication.getByRole('alert')).toContainText('differs from the reviewed output');
    await expect(reuseSelection).toHaveCount(0);
    await output.setInputFiles(publicInput);
    await compare.click();
    await reuseSelection.click();
    await expect(publication.getByRole('checkbox', { name: 'János Varga edited', exact: true })).toBeChecked();
    await expect(publication.getByRole('checkbox', { name: 'Anna Varga', exact: true })).not.toBeChecked();
    await expect(publication.getByRole('checkbox', { name: 'Include label in public output: János Varga edited', exact: true })).not.toBeChecked();
    await expect(exactOutput).toHaveCount(0);
    await expect(saveApproved).toHaveCount(0);
    await prepare.click();
    await expect(exactOutput).toBeVisible();
    await expect(exactOutput).not.toContainText('János Varga edited');
    await expect(saveApproved).toBeDisabled();
    await publication.getByRole('checkbox', { name: 'I reviewed this exact output, including identifying data, and approve it for public release.', exact: true }).check();
    // A private project edit invalidates even a selected public slice.
    await tree.getByLabel('Notes', { exact: true }).fill('Synthetic private note after approval');
    await tree.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saveApproved).toHaveCount(0);
    await expect(publication.getByRole('alert')).toContainText('project or selection changed');
    await publication.getByRole('button', { name: 'Close review', exact: true }).click();
    await verify.click();
    await output.setInputFiles(publicInput);
    await evidence.setInputFiles(privateInput);
    await compare.click();
    const impact = publication.getByRole('alert');
    await expect(impact).toContainText('selected public data is unchanged');
    await expect(impact).toContainText('original approval applies only to the earlier revision');
    await expect(impact).not.toContainText('Synthetic private note after approval');
    await expect(reuseSelection).toHaveCount(0);
    await requireFingerprint.check();
    await expect(impact).toHaveCount(0);
    await fingerprintFile.setInputFiles(compact);
    await compare.click();
    await expect(impact).toContainText('different project or revision');
    await expect(impact).not.toContainText('selected public data is unchanged');
    await expect(reuseSelection).toHaveCount(0);
    await publication.getByRole('button', { name: 'Close review', exact: true }).click();
    const overflow = await tree.evaluate((el) => ({
      width: el.clientWidth,
      scroll: el.scrollWidth,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.width + 1);
    await tree.locator('.genealogy-canvas').scrollIntoViewIfNeeded();
    await tree
      .locator('.genealogy-canvas')
      .screenshot({ path: testInfo.outputPath(`family-tree-${width}.png`) });
    await network.locator('.genealogy-canvas').scrollIntoViewIfNeeded();
    await network.locator('.genealogy-canvas').screenshot({
      path: testInfo.outputPath(`relationship-network-${width}.png`),
    });
    await page.reload();
    await page
      .getByRole('button', { name: 'Manuscript menu', exact: true })
      .click();
    await page.locator('[data-modules-navigation="true"]').click();
    tree = page.getByRole('region', { name: 'Family tree', exact: true });
    network = page.getByRole('region', {
      name: 'Relationship network',
      exact: true,
    });
    await expect(tree.locator('.genealogy-node')).toHaveCount(3);
    await expect(network.locator('.genealogy-node')).toHaveCount(3);
    await expect(tree.getByLabel('Display name', { exact: true })).toHaveValue(
      'János Varga edited',
    );
    const reopenedDownload = page.waitForEvent('download');
    await tree.getByRole('button', { name: 'Save portable project file', exact: true }).click();
    const reopenedProject = JSON.parse(await readFile((await (await reopenedDownload).path())!, 'utf8'));
    expect(reopenedProject.projectId).toBe(importedId);
    expect(reopenedProject.resources[1]).toEqual(portable.resources[1]);
    await tree
      .getByLabel('Import GEDCOM / JSON', { exact: true })
      .setInputFiles({
        name: 'invalid.ged',
        mimeType: 'text/plain',
        buffer: Buffer.from('not GEDCOM'),
      });
    await expect(tree.getByRole('alert')).toContainText('Invalid GEDCOM');
    await expect(tree.locator('.genealogy-node')).toHaveCount(3);
    expect(failures).toEqual([]);
  });
}
