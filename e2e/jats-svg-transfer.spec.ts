import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const corpus = JSON.parse(readFileSync(new URL('../tests/fixtures/omi-svg-static-v1.json', import.meta.url), 'utf8')) as {
  cases: { id: string; svg: string; accepted: boolean; kind: string }[];
};
const support = { protocol: 'omi-jats-images/1', mediaTypes: ['image/png', 'image/svg+xml'], maxBytes: 24 * 1024 * 1024,
  maxImages: 100, svg: { profile: 'omi-svg-static/1', maxBytes: 4 * 1024 * 1024 } };
const source = corpus.cases.find(item => item.id === 'outline-bezier-counters')!.svg;

test('native OJS JATS preserves exact SVG outline, gradient, mask and clip bytes in a real browser', async ({ page }) => {
  await installMockStudioApi(page); await signInToStudio(page);
  const samples = corpus.cases.filter(item => ['outline-bezier-counters', 'gradient-clip-mask'].includes(item.id)).map(item => item.svg);
  const result = await page.evaluate(async ({ samples, support }) => {
    const [{ preparePublicationArtifact }, { createAssetMetadata }, { putAssetPayload }, { createHtmlGalleyStudy }, versioning] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
      import('/tests/fixtures/htmlGalleyStudy.ts'), import('/src/model/versioning.ts'),
    ]);
    const manuscript = createHtmlGalleyStudy();
    manuscript.assets = [];
    for (const [index, svg] of samples.entries()) {
      const bytes = new TextEncoder().encode(svg), asset = await createAssetMetadata(bytes, { fileName: `vector-${index}.svg`, mediaType: 'image/svg+xml' });
      manuscript.assets.push(asset); await putAssetPayload(manuscript.id, asset.id, bytes);
      manuscript.sections[0]!.blocks.push({ id: `vector-${index}`, type: 'image', content: '', visual: {
        kind: 'image', assetId: asset.id, src: '', mediaType: 'image/svg+xml', alt: 'Synthetic vector figure', caption: 'Vector proof',
      } });
    }
    const state = versioning.extractManuscriptState(manuscript);
    const committed = { ...state, ...versioning.createInitialVersioningEnvelope(state, { summary: 'SVG transfer proof', timestamp: state.updatedAt, completeness: 'complete' }) };
    const before = JSON.stringify(committed);
    const output = await preparePublicationArtifact(committed, 'jats', {
      jatsImageUrlTemplate: 'https://journal.example.test/index.php/review/omiIntegration/jatsImage/12/13/OMI_IMAGE_SHA256',
      jatsImageTransfer: support as NonNullable<Parameters<typeof preparePublicationArtifact>[2]>['jatsImageTransfer'],
    });
    return { images: output.jatsImages, warnings: output.warnings, xml: output.previewText,
      unchanged: JSON.stringify(committed) === before, build: output.build };
  }, { samples, support });
  expect(result.images).toHaveLength(2); expect(result.warnings ?? []).toEqual([]); expect(result.unchanged).toBe(true);
  for (const [index, image] of result.images!.entries()) {
    const bytes = Buffer.from(image.contentBase64, 'base64');
    expect(image.mediaType).toBe('image/svg+xml'); expect(image.fileName).toMatch(/\.svg$/);
    expect(bytes.toString('utf8')).toBe(samples[index]);
    expect(image.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(result.xml).toContain(`/12/13/${image.sha256}`);
  }
  expect(result.build.output.format).toBe('jats');
});

test('legacy, unknown and malformed OJS capabilities produce transparent PNG while keeping source SVG exact', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async ({ source, support }) => {
    const [{ prepareOjsJatsImages }, { createVersionedTestManuscript }] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/tests/testManuscriptFixture.ts'),
    ]);
    const sourceBytes = new TextEncoder().encode(source), manuscript = createVersionedTestManuscript();
    manuscript.sections[0]!.blocks = [{ id: 'svg', type: 'image', content: '', visual: {
      kind: 'image', src: 'data:image/svg+xml;base64,' + btoa(Array.from(sourceBytes, byte => String.fromCharCode(byte)).join('')),
      mediaType: 'image/svg+xml', fileName: 'outline.svg', alt: 'Outlined letter',
    } }];
    const before = JSON.stringify(manuscript), outputs = [];
    for (const capability of [undefined, { ...support, protocol: 'omi-jats-images/2' },
      { ...support, svg: { profile: 'unknown/1', maxBytes: 4096 } }, { ...support, maxBytes: 0 }]) {
      const output = await prepareOjsJatsImages(manuscript, manuscript.id, 'https://journal.example.test/12/13/OMI_IMAGE_SHA256',
        capability as Parameters<typeof prepareOjsJatsImages>[3]);
      const image = output.images[0]!;
      const bytes = Uint8Array.from(atob(image.contentBase64), character => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: image.mediaType }));
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!; context.drawImage(bitmap, 0, 0); bitmap.close();
      outputs.push({ mediaType: image.mediaType, fileName: image.fileName, warnings: output.warnings,
        signature: Array.from(bytes.slice(0, 8)), width: canvas.width, height: canvas.height,
        transparentCorner: context.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data[3],
      });
    }
    return { outputs, unchanged: JSON.stringify(manuscript) === before };
  }, { source, support });
  expect(result.unchanged).toBe(true);
  for (const output of result.outputs) {
    expect(output.mediaType).toBe('image/png'); expect(output.fileName).toBe('outline.png');
    expect(output.signature).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect([output.width, output.height]).toEqual([750, 500]); expect(output.transparentCorner).toBe(0);
    expect(output.warnings.join(' ')).toContain('PNG compatibility');
  }
});

test('safe unsupported SVG receives PNG fallback; invalid XML and excessive masks never reach the canvas', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const samples = corpus.cases.filter(item => ['safe-filter-requires-png', 'script', 'excessive-mask', 'excessive-mask-work'].includes(item.id));
  samples.push({ id: 'invalid-character-reference', svg: source.replace('Ő', '&#0;'), accepted: false, kind: 'invalid' });
  const result = await page.evaluate(async ({ samples, support }) => {
    const [{ prepareOjsJatsImages }, { createVersionedTestManuscript }] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/tests/testManuscriptFixture.ts'),
    ]);
    const results = [];
    for (const sample of samples) for (const capability of [undefined, support]) {
      const manuscript = createVersionedTestManuscript();
      manuscript.sections[0]!.blocks = [{ id: 'svg', type: 'image', content: '', visual: { kind: 'image',
        src: 'data:image/svg+xml,' + encodeURIComponent(sample.svg), mediaType: 'image/svg+xml', alt: 'Synthetic SVG' } }];
      let canvases = 0, error = '', mediaType = '';
      const originalCreate = document.createElement;
      document.createElement = function (name: string, options?: ElementCreationOptions) {
        if (name === 'canvas') canvases++;
        return originalCreate.call(document, name, options);
      } as typeof document.createElement;
      try {
        const output = await prepareOjsJatsImages(manuscript, manuscript.id, 'https://journal.example.test/12/13/OMI_IMAGE_SHA256',
          capability as Parameters<typeof prepareOjsJatsImages>[3]);
        mediaType = output.images[0]!.mediaType;
      } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
      finally { document.createElement = originalCreate; }
      results.push({ id: sample.id, native: !!capability, canvases, error, mediaType });
    }
    return results;
  }, { samples, support });
  for (const output of result) {
    if (output.id === 'safe-filter-requires-png') {
      expect(output.error).toBe(''); expect(output.mediaType).toBe('image/png'); expect(output.canvases).toBeGreaterThan(0);
    } else {
      expect(output.error).not.toBe(''); expect(output.mediaType).toBe(''); expect(output.canvases).toBe(0);
    }
  }
});

test('OMP JATS preparation binds an immutable proof image set and uses PNG fallback before validation', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async ({ source, support }) => {
    const [{ preparePublicationArtifact }, { prepareOmpPublicationProof }, { createHtmlGalleyStudy }, versioning] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/src/app/ompChapterProofActions.ts'),
      import('/tests/fixtures/htmlGalleyStudy.ts'), import('/src/model/versioning.ts'),
    ]);
    const draft = createHtmlGalleyStudy();
    draft.sections[0]!.blocks.push({ id: 'omp-svg', type: 'image', content: '', visual: { kind: 'image',
      src: 'data:image/svg+xml,' + encodeURIComponent(source), mediaType: 'image/svg+xml', alt: 'Synthetic figure', fileName: 'outline.svg' } });
    const state = versioning.extractManuscriptState(draft);
    const manuscript = { ...state, ...versioning.createInitialVersioningEnvelope(state, { summary: 'OMP vector proof', timestamp: state.updatedAt, completeness: 'complete' }) };
    const before = JSON.stringify(manuscript), outputs = [];
    const identity = { installationId: 'press-a', contextId: 7, submissionId: 12, publicationId: 13 };
    for (const mode of ['native', 'fallback', 'capability-loss']) {
      let imageCapability: unknown = mode === 'fallback' ? undefined : support;
      const calls: { action: string; imageSet?: string; mediaType?: string }[] = [];
      const prepared = await prepareOmpPublicationProof({ identity, manuscriptId: manuscript.id, format: 'jats', locale: manuscript.locale,
        genreId: 2, assertCurrent: () => { if (JSON.stringify(manuscript) !== before) throw new Error('Source changed'); },
        send: async request => {
          calls.push({ action: request.action, imageSet: request.jatsImageSet,
            mediaType: request.action === 'inspect' ? undefined : request.jatsImages?.[0]?.mediaType });
          if (request.action === 'inspect') return { target: { ...identity, protocol: 'omi-publication-artifact/1', title: 'Book', published: false,
            locales: [manuscript.locale], genres: [{ id: 2, label: 'Book' }], workflowToken: 'a'.repeat(64),
            formats: [{ id: 'jats', label: 'JATS XML', mediaType: 'application/xml', extension: 'xml', maxBytes: 8388608, available: true, requires: null }],
            provenance: { required: true, model: 'omi-publication-build', version: '0.1.0', digest: 'sha256' },
            authority: { representation: 'publicationFormat', formatApprovedByDefault: false, formatAvailableByDefault: false, proofViewableByDefault: false },
            jatsImages: { imageSet: request.jatsImageSet!,
              imageUrlTemplate: `https://press.example.test/omiIntegration/jatsImage/12/13/0/0/${request.jatsImageSet}/OMI_IMAGE_SHA256`,
              imageTransfer: imageCapability as NonNullable<Parameters<typeof preparePublicationArtifact>[2]>['jatsImageTransfer'] },
          } };
          const base = { ...identity, format: request.format, mediaType: request.mediaType, artifactFileName: request.fileName,
            sha256: request.build.output.digest.value, buildId: request.build.id, published: false as const,
            jatsImageSet: request.jatsImageSet, jatsImageDigests: request.jatsImages?.map(image => image.sha256) };
          if (request.action === 'validate') return { validation: { ...base, protocol: 'omi-publication-artifact-validation/1' as const,
            workflowToken: 'a'.repeat(64), validated: true as const } };
          return { receipt: { ...base, protocol: 'omi-publication-artifact/1' as const, publicationFormatId: 21, submissionFileId: 22,
            unchanged: false, provenanceVerified: true as const, formatApproved: false, formatAvailable: false, proofViewable: false } };
        },
        prepare: remote => preparePublicationArtifact(manuscript, 'jats', { jatsImageUrlTemplate: remote.jatsImages?.imageUrlTemplate,
          jatsImageTransfer: remote.jatsImages?.imageTransfer }),
      });
      if (mode === 'capability-loss') imageCapability = undefined;
      let error = '';
      try { await prepared.execute(true); } catch (cause) { error = String(cause); }
      const image = prepared.artifact.jatsImages![0]!;
      outputs.push({ mode, image, calls, error, warnings: prepared.artifact.warnings, xml: prepared.artifact.previewText });
    }
    return { outputs, unchanged: JSON.stringify(manuscript) === before };
  }, { source, support });
  expect(result.unchanged).toBe(true);
  expect(new Set(result.outputs.map(output => output.calls[0]!.imageSet)).size).toBe(3);
  for (const output of result.outputs) {
    expect(new Set(output.calls.map(call => call.imageSet)).size).toBe(1);
    expect(output.calls[0]!.imageSet).toMatch(/^[a-f0-9]{64}$/);
    expect(output.xml).toContain(`/0/0/${output.calls[0]!.imageSet}/${output.image.sha256}`);
    if (output.mode === 'fallback') {
      expect(output.image.mediaType).toBe('image/png');
      expect(Array.from(Buffer.from(output.image.contentBase64, 'base64').subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(output.warnings?.join(' ')).toContain('PNG compatibility');
    } else {
      expect(output.image.mediaType).toBe('image/svg+xml');
      expect(Buffer.from(output.image.contentBase64, 'base64').toString('utf8')).toBe(source);
    }
    if (output.mode === 'capability-loss') {
      expect(output.error).toContain('capability');
      expect(output.calls.map(call => call.action)).toEqual(['inspect', 'validate', 'inspect']);
    } else {
      expect(output.error).toBe('');
      expect(output.calls.map(call => call.action)).toEqual(['inspect', 'validate', 'inspect', 'transfer']);
    }
  }
});

test('JATS compatibility PNG renders graphic effects without changing the editable SVG', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const transfer = await page.evaluate(async capability => {
    const [{ prepareJatsImages }, { createVersionedTestManuscript }, { applyVectorDocumentEdit }] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/services/vectorDocumentEditing.ts'),
    ]);
    const results = [];
    for (const withShadow of [false, true]) {
      const drawing = applyVectorDocumentEdit('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100">' +
        '<rect width="60" height="80" fill="#ffff00"/><rect id="card" x="20" y="10" width="80" height="60" fill="#00ffff"/></svg>',
        { type: 'effects', id: 'card', settings: { blend: 'multiply', ...(withShadow && {
          filter: { blur: 1, shadow: { x: 25, y: 0, blur: 2, opacity: .8, color: '#000000' } },
        }) } });
      const manuscript = createVersionedTestManuscript();
      const visual = { kind: 'image' as const, src: 'data:image/svg+xml,' + encodeURIComponent(drawing),
        mediaType: 'image/svg+xml', alt: 'Overlapping rectangles' };
      manuscript.sections[0]!.blocks = [{ id: 'svg', type: 'image', content: '', visual }];
      const original = JSON.stringify(manuscript);
      const output = await prepareJatsImages(manuscript, manuscript.id,
        'https://journal.example.test/12/13/OMI_IMAGE_SHA256', capability);
      const image = output.images[0]!, png = new Image();
      png.src = 'data:' + image.mediaType + ';base64,' + image.contentBase64;
      await png.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 160; canvas.height = 100;
      const context = canvas.getContext('2d')!;
      context.drawImage(png, 0, 0, 160, 100);
      results.push({ media: image.mediaType, preserved: original === JSON.stringify(manuscript),
        overlap: Array.from(context.getImageData(40, 35, 1, 1).data), alpha: context.getImageData(115, 35, 1, 1).data[3] });
    }
    return results;
  }, support);
  for (const result of transfer) {
    expect(result.media).toBe('image/png');
    expect(result.preserved).toBe(true);
    expect(result.overlap).toEqual([0, 255, 0, 255]);
  }
  expect(transfer[0]!.alpha).toBe(0);
  expect(transfer[1]!.alpha).toBeGreaterThan(180);
});

test('JATS compatibility PNG renders a linked symbol, repeating motifs and transparent gaps', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const transfer = await page.evaluate(async capability => {
    const [{ prepareJatsImages }, { createVersionedTestManuscript }, { applyVectorDocumentEdit, inspectVectorDocument }] = await Promise.all([
      import('/src/services/publicationArtifact.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/services/vectorDocumentEditing.ts'),
    ]);
    const master = applyVectorDocumentEdit('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100">' +
      '<rect id="stamp" width="20" height="20" fill="#007799"/><rect id="paper" x="90" width="70" height="90"/></svg>',
      { type: 'symbol-save', ids: ['stamp'], name: 'Fejléc' });
    const symbol = inspectVectorDocument(master).symbols[0]!.id;
    const linked = applyVectorDocumentEdit(master, { type: 'symbol-place', symbol });
    const drawing = applyVectorDocumentEdit(linked, { type: 'pattern', id: 'paper',
      tile: { symbol, width: 20, gapX: 10, gapY: 10, x: 0, y: 0, angle: 0 } });
    const manuscript = createVersionedTestManuscript();
    manuscript.sections[0]!.blocks = [{ id: 'artwork', type: 'image', content: '', visual: { kind: 'image',
      src: 'data:image/svg+xml,' + encodeURIComponent(drawing), mediaType: 'image/svg+xml', alt: 'Linked decorations' } }];
    const original = JSON.stringify(manuscript);
    const output = await prepareJatsImages(manuscript, manuscript.id,
      'https://journal.example.test/12/13/OMI_IMAGE_SHA256', capability);
    const image = output.images[0]!, png = new Image();
    png.src = 'data:' + image.mediaType + ';base64,' + image.contentBase64;
    await png.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 100;
    const context = canvas.getContext('2d')!;
    context.drawImage(png, 0, 0, 160, 100);
    return { media: image.mediaType, preserved: original === JSON.stringify(manuscript),
      pixels: [80, 100, 115, 130].map(x => Array.from(context.getImageData(x, 45, 1, 1).data)) };
  }, support);
  const teal = [0, 119, 153, 255];
  expect(transfer).toEqual({ media: 'image/png', preserved: true, pixels: [teal, teal, [0, 0, 0, 0], teal] });
});
