import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument, OPS, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdfVectors } from '../src/services/pdfVectorImport.ts';
import { inspectVectorDocument, applyVectorDocumentEdit } from '../src/services/vectorDocumentEditing.ts';
import { pdfArtwork } from './fixtures/pdfArtwork.ts';

async function read(page: number, outlines = true) {
  const task = getDocument({ data: Uint8Array.from(pdfArtwork()), disableWorkerRendering: true,
    useWorkerFetch: false, useWasm: false, stopAtErrors: true, disableFontFace: true, useSystemFonts: false });
  try { return await extractPdfVectors(await (await task.promise).getPage(page), outlines); }
  finally { await task.destroy(); }
}

test('PDF curves retain editable Bézier nodes, page-space clipping, styles and graphics state', async () => {
  const { width, height, svg, paths, warnings } = await read(1);
  assert.deepEqual([width, height, paths, warnings], [320, 160, 2, []]);
  assert.match(svg, /clip-rule="evenodd"/);
  assert.match(svg, /stroke-dasharray="6 2" stroke-dashoffset="1"/);
  assert.match(svg, /stroke-linecap="round" stroke-linejoin="bevel"/);
  assert.match(svg, /fill-opacity="0.6".*stroke-opacity="0.8"/);
  assert.match(svg, /<path id="pdf-path-2" [^>]+fill="#008000"\/>/);
  assert.doesNotMatch(svg, /example\.invalid|secret|href|<image/);
  const edited = applyVectorDocumentEdit(svg, { type: 'path-node', id: 'pdf-path-1', index: 1, point: 'control1', x: 42, y: 62 });
  assert.match(inspectVectorDocument(edited).elements.find(e => e.id === 'pdf-path-1')!.attributes.d, /C\s*42[ ,]+62/);
  assert.match(edited, /clip-path="url\(#pdf-clip-1\)"/);
});

test('mixed pages explicitly report omitted images and scans never produce an empty artwork block', async () => {
  const mixed = await read(2), scan = await read(3);
  assert.deepEqual([mixed.paths, mixed.warnings, scan.paths, scan.warnings], [1, ['images'], 0, ['images']]);
  assert.doesNotMatch(mixed.svg, /<image|data:|base64/);
  assert.equal(scan.svg, '');
});

test('page rotation, crop box and nested form transforms apply once to both path and clip', async () => {
  const { svg, width, height, warnings } = await read(4);
  assert.deepEqual([width, height, warnings], [120, 280, []]);
  assert.equal(svg.match(/matrix\(0 2\.66666667 1\.33333333 0 26\.6666667 13\.3333333\)/g)?.length, 2);
  assert.match(svg, /M0 0L60 0L60 40L0 40Z/);
});

test('embedded outlines use kerning and new baselines, gradients stay local and text can be excluded', async () => {
  const { svg, paths, glyphs, warnings } = await read(5);
  assert.deepEqual([paths, glyphs, warnings], [1, 3, []]);
  assert.match(svg, /<linearGradient .*gradientUnits="userSpaceOnUse"/);
  assert.match(svg, /fill="url\(#pdf-gradient-1\)"/);
  assert.doesNotMatch(svg, /<text|FontFile|base64/);
  const elements = inspectVectorDocument(svg).elements;
  const origin = (id: number) => elements.find(e => e.id === 'pdf-glyph-' + id)!.matrix.slice(4);
  assert.ok(Math.abs(origin(2)[0] - 36.8) < 0.00001);
  assert.equal(origin(3)[0], origin(1)[0]);
  assert.ok(Math.abs(origin(3)[1] - origin(1)[1] - 60) < 0.00001);
  const without = await read(5, false);
  assert.deepEqual([without.paths, without.glyphs, without.warnings], [1, 0, ['text']]);
});

function mock(ops: [number, unknown[]][]): PDFPageProxy {
  return {
    getViewport: () => ({ transform: [1, 0, 0, 1, 0, 0], width: 120, height: 80 }),
    getOperatorList: async () => ({ fnArray: ops.map(([op]) => op), argsArray: ops.map(([, args]) => args) }),
  } as unknown as PDFPageProxy;
}
const draw: [number, unknown[]] = [OPS.constructPath, [OPS.fill, [new Float32Array([0, 1, 2, 1, 5, 1, 1, 8, 8, 4])], [1, 1, 8, 8]]];

test('masked, optional or malformed paints cannot leak hidden shapes, URLs or raw strings', async () => {
  const result = await extractPdfVectors(mock([
    [OPS.beginMarkedContentProps, ['OC', {}]], draw, [OPS.endMarkedContent, []],
    [OPS.save, []], [OPS.setGState, [[['SMask', true]]]], draw, [OPS.restore, []],
    [OPS.setFillRGBColor, ['url(https://example.invalid)']], draw, [OPS.setFillRGBColor, ['#ffcc11']], draw,
  ]));
  assert.deepEqual(result.warnings, ['layers', 'effects']);
  assert.equal(result.paths, 1);
  assert.doesNotMatch(result.svg, /example|url\(/);
});

test('aborted, non-finite, oversized and unbalanced operator lists are rejected', async () => {
  await assert.rejects(extractPdfVectors(mock([draw]), true, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(extractPdfVectors(mock([[OPS.transform, [1, 0, 0, 1, NaN, 0]], draw])), RangeError);
  await assert.rejects(extractPdfVectors(mock([[OPS.constructPath, [OPS.fill, [[0, 1, 2, 2]], []]]])), RangeError);
  await assert.rejects(extractPdfVectors(mock(Array(100_001).fill(draw))), RangeError);
  await assert.rejects(extractPdfVectors(mock([[OPS.save, []], draw])), RangeError);
});

test('alpha masks are local stencils and unsupported mask transfers suppress the covered artwork', async () => {
  const mask = (map?: number[]) => mock([
    [OPS.beginGroup, [{ smask: { subtype: 'Alpha', transferMap: map }, bbox: [0, 0, 120, 80] }]],
    [OPS.setGState, [[['ca', 0.5]]]], draw, [OPS.endGroup, []],
    [OPS.setGState, [[['SMask', true]]]], draw, [OPS.setGState, [[['SMask', false]]]], draw,
  ]);
  const { svg, paths, warnings } = await extractPdfVectors(mask());
  assert.deepEqual([paths, warnings], [2, []]);
  assert.match(svg, /<mask .*mask-type="alpha".*<path id="pdf-stencil-1".*fill="#ffffff" fill-opacity="0.5".*<\/mask>/);
  assert.match(svg, /<g mask="url\(#pdf-mask-\d+\)"[^>]*><path id="pdf-path-1".*<\/g><path id="pdf-path-2"/);
  const inverse = await extractPdfVectors(mask(Array.from({ length: 256 }, (_, i) => 255 - i)));
  assert.match(inverse.svg, /<mask .*<rect .*fill="#ffffff".*<path id="pdf-stencil-1".*fill="#000000"/);
  const omitted = await extractPdfVectors(mask([1, 0, 1]));
  assert.deepEqual([omitted.paths, omitted.warnings], [1, ['effects']]);
  assert.doesNotMatch(omitted.svg, /<mask|pdf-stencil/);
});

test('inverted opaque form bounds stay an alpha cutout in page space when reprinted', async () => {
  const box = [0, 0, 12, 8];
  const transferMap = Uint8Array.from({ length: 256 }, (_, i) => 255 - i);
  const { svg, warnings } = await extractPdfVectors(mock([
    [OPS.transform, [2, 0, 0, -3, 10, 70]],
    [OPS.beginGroup, [{ smask: { subtype: 'Alpha', transferMap }, bbox: box }]],
    [OPS.constructPath, [OPS.fill, [[0, 0, 0, 1, 12, 0, 1, 12, 8, 1, 0, 8, 4]], box]],
    [OPS.endGroup, []], [OPS.setGState, [[['SMask', true]]]], draw,
  ]));
  assert.deepEqual(warnings, []);
  assert.match(svg, /mask-type="alpha"/);
  assert.match(svg, /fill-rule="evenodd" d="M0 0H120V80H0ZM10 70L34 70L34 46L10 46Z"/);
  assert.doesNotMatch(svg, /pdf-stencil|<image/);
});

test('a single grayscale opacity tile remains a vector gradient, repeated or coloured tiles require review', async () => {
  function page(step = 120, color = '#ffffff', shift = 0) {
    const bbox = [0, 0, 120, 80], id = [1, 0, 0, 1, 0, 0];
    const rect = [OPS.eoFill, [[0, 0, 0, 1, 120, 0, 1, 120, 80, 1, 0, 80, 4]], bbox];
    const group = { bbox, smask: { subtype: 'Luminosity', backdrop: '#000000' } };
    const tile = {
      fnArray: [OPS.beginGroup, OPS.paintFormXObjectBegin, OPS.setFillColorN, OPS.constructPath, OPS.paintFormXObjectEnd,
        OPS.endGroup, OPS.setGState, OPS.setFillColorN, OPS.constructPath],
      argsArray: [[group], [null, null], ['Shading', 'ramp', id], rect, [], [group], [[['SMask', true]]], ['Shading', 'white', id], rect],
    };
    const page = mock([
      [OPS.beginGroup, [{ smask: { subtype: 'Alpha' }, bbox }]],
      [OPS.setFillColorN, ['TilingPattern', null, tile, id, bbox, step, 80, 1, 1]],
      [OPS.transform, [1, 0, 0, 1, shift, 0]], draw, [OPS.endGroup, []], [OPS.setGState, [[['SMask', true]]]], draw,
    ]);
    Object.assign(page, { objs: { has: () => true, get: (name: string) => ['RadialAxial', 'axial', null,
      name === 'ramp' ? [[0, '#000000'], [1, color]] : [[0, '#ffffff'], [1, '#ffffff']], [0, 0], [100, 0]] } });
    return page;
  }
  const { svg, warnings, paths } = await extractPdfVectors(page());
  assert.deepEqual([warnings, paths], [[], 1]);
  assert.match(svg, /<linearGradient .*stop-opacity="0".*stop-opacity="1"/);
  assert.match(svg, /mask-type="alpha".*fill="url\(#pdf-gradient-/);
  for (const unsupported of [page(60), page(120, '#ff0000'), page(120, '#ffffff', 118)]) {
    const result = await extractPdfVectors(unsupported);
    assert.deepEqual([result.svg, result.warnings], ['', ['effects']]);
  }
});

test('LaTeX vector round trips preserve clipped paths, rotation, glyph outlines, ink and gradients in rendered pages', async () => {
  const { vectorSheet } = await import('../src/services/latexPdfFigures.ts');
  const settings = { disableWorkerRendering: true, useWorkerFetch: false, useWasm: false, stopAtErrors: true,
    disableFontFace: true, useSystemFonts: false };
  const task = getDocument({ data: Uint8Array.from(pdfArtwork()), ...settings });
  const doc = await task.promise;
  async function pixels(page: PDFPageProxy) {
    const viewport = page.getViewport({ scale: 2 });
    const target = doc.canvasFactory.create(Math.round(viewport.width), Math.round(viewport.height));
    try {
      await page.render({ canvas: target.canvas, viewport, annotationMode: 0 }).promise;
      return target.context.getImageData(0, 0, target.canvas.width, target.canvas.height).data;
    } finally { doc.canvasFactory.destroy(target); }
  }
  try {
    for (const number of [1, 4, 5]) {
      const original = await doc.getPage(number);
      const { svg, width, height, paths, glyphs } = await extractPdfVectors(original);
      const bytes = vectorSheet(new TextEncoder().encode(svg), { width: width * .75, height: height * .75, page: 1, count: 1 });
      assert.doesNotMatch(new TextDecoder().decode(bytes), /\/Subtype \/Image|example\.invalid|secret/);
      const output = getDocument({ data: bytes, ...settings });
      try {
        const page = await (await output.promise).getPage(1);
        const roundTrip = await extractPdfVectors(page);
        assert.deepEqual(roundTrip.warnings, []);
        assert.equal(roundTrip.paths, paths + glyphs);
        if (number === 1) {
          assert.match(roundTrip.svg, /clip-rule="evenodd"/);
          assert.match(roundTrip.svg, /stroke-dasharray="6 2" stroke-dashoffset="1"/);
          assert.match(roundTrip.svg, /fill-opacity="0.6".*stroke-opacity="0.8"/);
        }
        if (number === 5) assert.match(roundTrip.svg, /linearGradient/);
        const a = await pixels(original), b = await pixels(page);
        assert.equal(a.length, b.length);
        const different = a.reduce((n, v, i) => n + Number(Math.abs(v - b[i]!) > 8), 0);
        assert.ok(different < a.length * 0.0005, 'unexpected rendered differences on page ' + number + ': ' + different);
      } finally { await output.destroy(); }
    }
  } finally { await task.destroy(); }
});

test('LaTeX converts geometric shapes, quadratic curves and multistop radial gradients and rejects unsupported compositing', async () => {
  const { vectorSheet } = await import('../src/services/latexPdfFigures.ts');
  const make = (markup: string) => vectorSheet(new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120">' + markup + '</svg>'),
  { width: 120, height: 90, page: 1, count: 1 });
  const bytes = make(`<defs><radialGradient id="r" gradientUnits="userSpaceOnUse" fx="40" fy="40" cx="40" cy="40" r="30">
    <stop offset="0" stop-color="#f00"/><stop offset="0.4" stop-color="#0f0"/><stop offset="1" stop-color="#00f"/>
    </radialGradient></defs>
    <g transform="translate(5 6)" fill="#abc" stroke="#010203">
      <circle cx="40" cy="40" r="30" fill="url(#r)"/>
      <rect x="80" y="12" width="30" height="24" rx="3"/>
      <ellipse cx="92" cy="72" rx="9" ry="15"/>
      <polygon points="4,95 10,85 16,95"/>
      <path d="M2 3 Q5 9 10 3" fill="none" stroke-dasharray="2,1" stroke-dashoffset="-1"/>
    </g>`);
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /\/FunctionType 3/);
  assert.match(text, /4 7 6\.66666667 7 10 3 c/);
  const task = getDocument({ data: bytes });
  try {
    const drawing = await extractPdfVectors(await (await task.promise).getPage(1));
    assert.deepEqual(drawing.warnings, []);
    assert.equal(drawing.paths, 5);
    assert.match(drawing.svg, /radialGradient/);
    assert.match(drawing.svg, /stroke-dasharray="2 1" stroke-dashoffset="2"/);
  } finally { await task.destroy(); }
  for (const unsupported of [
    '<g opacity=".6"><circle cx="4" cy="4" r="3"/></g>',
    '<path d="M1 1L4 5Z" fill="#aaa" stroke="red" opacity=".5"/>',
    '<defs><clipPath id="c" clipPathUnits="objectBoundingBox"><rect width="1" height="1"/></clipPath></defs><path clip-path="url(#c)" d="M1 1L4 5Z"/>',
    '<defs><style>path { fill: red }</style></defs><path d="M1 1L4 5Z"/>',
    '<path d="M0 0L1 1" stroke="red" stroke-dasharray="1 2] 0 d"/>',
  ]) assert.throws(() => make(unsupported));
});
