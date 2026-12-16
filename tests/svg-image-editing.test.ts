import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import { DEFAULT_IMAGE_EDITS, DEFAULT_RASTER_TONE, ImageEditingError, applyImageEditTones, normalizeImageEdits,
  type ImageEditRecipe } from '../src/model/imageEditing.ts';
import { inspectSvgImage, renderEditedSvg, resolveSvgPresentation, resolveSvgPresentations,
  svgImageEditDimensions, SVG_IMAGE_MAX_SOURCE_BYTES } from '../src/services/svgImageEditing.ts';

const namespace = 'http://www.w3.org/2000/svg';
const encoder = new TextEncoder();
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const svg = (body = '<path id="shape" d="M10 20H90V60H10Z" fill="#d02040"/>', attributes = 'width="80" height="40" viewBox="10 20 80 40"') =>
  `<svg xmlns="${namespace}" ${attributes}>${body}</svg>`;
const bytes = (source: string) => encoder.encode(source);
const recipe = (change: Partial<ImageEditRecipe> = {}) => normalizeImageEdits({ ...DEFAULT_IMAGE_EDITS, ...change });
const document = (source: string) => new DOMParser().parseFromString(source, 'image/svg+xml');
const element = (source: string, id: string) => {
  const result = Array.from(document(source).getElementsByTagName('*')).find(item => item.getAttribute('id') === id);
  assert.ok(result, `Expected SVG element ${id}`);
  return result;
};
const rejected = (source: string, code?: string) => assert.throws(() => inspectSvgImage(bytes(source)),
  (error: unknown) => error instanceof ImageEditingError && (!code || error.code === code));

test('SVG admission retains offset viewBoxes, physical units, fractional sizes and original bytes', () => {
  const source = bytes(svg('<title>Árvíztűrő tükörfúrógép</title><path d="M10 20h80v40h-80Z"/>',
    'width="25.4mm" height="0.5in" viewBox="10 20 80 40" preserveAspectRatio="xMinYMax slice"'));
  const before = source.slice();
  const admitted = inspectSvgImage(source);
  assert.deepEqual([admitted.width, admitted.height], [96, 48]);
  assert.deepEqual(admitted.viewBox, { x: 10, y: 20, width: 80, height: 40 });
  assert.equal(admitted.preserveAspectRatio, 'xMinYMax slice');
  assert.match(admitted.svg, /Árvíztűrő tükörfúrógép/);
  assert.deepEqual(source, before);
  assert.deepEqual(inspectSvgImage(bytes(svg('', 'viewBox="-4 2 12.5 6.25"'))).viewBox,
    { x: -4, y: 2, width: 12.5, height: 6.25 });
  assert.equal(inspectSvgImage(bytes(svg('', 'height="30" viewBox="0 0 80 40"'))).width, 60);
  assert.equal(inspectSvgImage(bytes(svg('', 'width="80" style="width:1in!important;height:0.5in"'))).width, 96);
  const fallback = inspectSvgImage(bytes(svg('', '')));
  assert.deepEqual([fallback.width, fallback.height], [300, 150]);
});

test('vector edit geometry keeps fractional crop edges and allows proportional upscaling', () => {
  const plan = svgImageEditDimensions(12.5, 6.25, recipe({
    crop: { x: 0.1, y: 0.2, width: 0.6, height: 0.4 }, rotation: 90, outputWidth: 100,
  }));
  assert.deepEqual(plan.crop, { x: 1.25, y: 1.25, width: 7.5, height: 2.5000000000000004 });
  assert.ok(Math.abs(plan.rotatedWidth - 2.5) < 1e-12);
  assert.equal(plan.rotatedHeight, 7.5);
  assert.ok(Math.abs(plan.height - 300) < 1e-10);
  assert.equal(plan.width, 100);
  const diagonal = svgImageEditDimensions(80, 40, recipe({ rotation: 30 }));
  assert.ok(Math.abs(diagonal.width - (80 * Math.cos(Math.PI / 6) + 20)) < 1e-10);
  assert.ok(Math.abs(diagonal.height - (40 * Math.cos(Math.PI / 6) + 40)) < 1e-10);
});

test('rendering retains native shapes, editable text and source root transforms exactly once', async () => {
  const original = svg('<title>Original</title><path id="path" d="M10 20H90V60H10Z"/>' +
    '<text id="label" x="12" y="35" font-size="12" data-omi-label="true"><tspan>Szöveg</tspan></text>',
  'id="source" width="80" height="40" x="900" y="300" viewBox="10 20 80 40" transform="translate(2 3)"');
  const source = bytes(original), before = source.slice();
  const result = renderEditedSvg(source, recipe({ rotation: 90, flipX: true, outputWidth: 400 }));
  assert.equal(result.backend, 'vector');
  assert.equal(result.blob.type, 'image/svg+xml');
  assert.deepEqual([result.width, result.height, result.sourceWidth, result.sourceHeight], [400, 800, 80, 40]);
  const output = await result.blob.text();
  const parsed = document(output), root = element(output, 'source');
  assert.equal(parsed.getElementsByTagName('path').length, 1);
  assert.equal(parsed.getElementsByTagName('text').length, 1);
  assert.equal(parsed.getElementsByTagName('image').length, 0);
  assert.equal(element(output, 'label').textContent, 'Szöveg');
  assert.equal(root.getAttribute('transform'), 'translate(2 3)');
  assert.equal(root.getAttribute('viewBox'), '10 20 80 40');
  assert.deepEqual([root.getAttribute('x'), root.getAttribute('y')], ['0', '0']);
  assert.equal(output.match(/translate\(2 3\)/g)?.length, 1);
  assert.deepEqual(source, before);
  assert.deepEqual([inspectSvgImage(bytes(output)).width, inspectSvgImage(bytes(output)).height], [400, 800]);
});

test('cropping uses source viewport coordinates independently of its viewBox offset', async () => {
  const result = renderEditedSvg(bytes(svg()), recipe({ crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, flipY: true }));
  assert.deepEqual([result.width, result.height], [40, 20]);
  const source = await result.blob.text();
  const roots = Array.from(document(source).getElementsByTagName('svg'));
  assert.equal(roots.length, 3);
  assert.deepEqual(roots.map(item => item.getAttribute('viewBox')), ['0 0 40 20', '20 10 40 20', '10 20 80 40']);
  assert.match(source, /scale\(1 -1\)/);
  assert.equal(roots[1]!.getAttribute('overflow'), 'hidden');
});

test('an sRGB SVG color matrix matches raster brightness, contrast, saturation and grayscale', async () => {
  const samples = new Uint8ClampedArray([10, 70, 190, 255, 0, 255, 120, 63, 225, 130, 32, 127, 255, 255, 255, 0]);
  for (const change of [{ brightness: 17 }, { contrast: 73 }, { saturation: 42 },
    { grayscale: true }, { brightness: -27, contrast: 88, saturation: -67 }, { brightness: 71, contrast: -100, saturation: 100 }]) {
    const edits = recipe(change), expected = samples.slice();
    applyImageEditTones(expected, edits);
    const output = await renderEditedSvg(bytes(svg()), edits).blob.text();
    const matrix = document(output).getElementsByTagName('feColorMatrix')[0]!;
    assert.equal(matrix.getAttribute('color-interpolation-filters'), 'sRGB');
    const coefficients = matrix.getAttribute('values')!.split(/\s+/).map(Number);
    assert.equal(coefficients.length, 20);
    for (let pixel = 0; pixel < samples.length; pixel += 4) for (let channel = 0; channel < 4; channel++) {
      const value = coefficients.slice(channel * 5, channel * 5 + 4).reduce((sum, entry, index) =>
        sum + entry * samples[pixel + index]! / 255, coefficients[channel * 5 + 4]!) * 255;
      assert.ok(Math.abs(Math.max(0, Math.min(255, Math.round(value))) - expected[pixel + channel]!) <= 1,
        `Tone mismatch ${JSON.stringify(change)} at pixel ${pixel / 4}, channel ${channel}`);
    }
  }
});

test('neutral SVG edits add no filter and bounded previews preserve proportional geometry', async () => {
  const neutral = await renderEditedSvg(bytes(svg()), recipe()).blob.text();
  assert.equal(document(neutral).getElementsByTagName('filter').length, 0);
  const large = bytes(svg('<rect width="8000" height="4000"/>', 'width="8000" height="4000" viewBox="0 0 8000 4000"'));
  const preview = renderEditedSvg(large, recipe({ brightness: 10 }), { previewMaxEdge: 1200 });
  assert.deepEqual([preview.width, preview.height], [1200, 600]);
  assert.equal(inspectSvgImage(bytes(await preview.blob.text())).height, 600);
  assert.throws(() => renderEditedSvg(large, recipe()), (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
  for (const maximum of [0, 1601, 0.5, Infinity]) assert.throws(() => renderEditedSvg(bytes(svg()), recipe(), { previewMaxEdge: maximum }), ImageEditingError);
});

test('SVG editing cancels before parsing and rejects oversized or underflowing output dimensions', () => {
  const abort = new AbortController(); abort.abort();
  assert.throws(() => renderEditedSvg(bytes('not xml'), recipe(), { signal: abort.signal }),
    (error: unknown) => error instanceof ImageEditingError && error.code === 'cancelled');
  assert.throws(() => renderEditedSvg(bytes(svg()), recipe({ outputWidth: 16384 })),
    (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
  assert.throws(() => renderEditedSvg(bytes(svg()), recipe({ crop: { x: 0, y: 0, width: Number.MIN_VALUE, height: 1 } })), ImageEditingError);
});

test('gradients, clipping, masks, markers, local use and embedded static raster images survive a round trip', async () => {
  const source = svg('<defs><linearGradient id="g"><stop offset="0%" stop-color="red"/><stop offset="100%" stop-color="blue"/></linearGradient>' +
    '<linearGradient id="g2" href="#g"/><clipPath id="c"><rect width="80" height="40"/></clipPath>' +
    '<mask id="m"><rect width="80" height="40" fill="white"/></mask>' +
    '<marker id="arrow" markerWidth="10" markerHeight="10"><path d="M0 0L10 5 0 10Z"/></marker>' +
    '<path id="base" d="M10 20H90V60H10Z"/></defs>' +
    '<use id="copy" href="#base" fill="url(#g2)" clip-path="url(#c)" mask="url(#m)" marker-end="url(#arrow)"/>' +
    `<image id="embedded" x="0" y="0" width="1" height="1" href="data:image/png;base64,${png}"/>`);
  const output = await renderEditedSvg(bytes(source), recipe({ contrast: 15 })).blob.text();
  const reopened = inspectSvgImage(bytes(output));
  assert.equal(element(reopened.svg, 'copy').getAttribute('href'), '#base');
  assert.equal(element(reopened.svg, 'copy').getAttribute('fill'), 'url(#g2)');
  assert.equal(element(reopened.svg, 'embedded').getAttribute('href'), `data:image/png;base64,${png}`);
  assert.equal(document(reopened.svg).getElementsByTagName('linearGradient').length, 2);
});

test('stylesheet scoping preserves root specificity, source effects and unchanged path presentation', async () => {
  const source = svg('<style>:root{fill:red}svg{fill:blue}g{opacity:.7}.paint{stroke:green}#shape{stroke-width:3!important}' +
    '.omi-vector-root{fill:yellow}</style><g id="group"><path id="shape" class="paint" d="M10 20H90V60H10Z"/></g>',
  'id="original" width="80" height="40" viewBox="10 20 80 40"');
  const before = resolveSvgPresentations(bytes(source));
  const output = await renderEditedSvg(bytes(source), recipe({ rotation: 90 })).blob.text();
  const after = resolveSvgPresentations(bytes(output));
  assert.equal(before.original!.fill, 'red');
  for (const id of ['original', 'group', 'shape']) for (const key of ['fill', 'stroke', 'stroke-width', 'opacity']) {
    assert.equal(after[id]?.[key], before[id]?.[key], `${id} ${key} changed when SVG wrappers were added`);
  }
  const generated = Array.from(document(output).getElementsByTagName('g')).filter(item => item.getAttribute('id') !== 'group');
  for (const group of generated) assert.notEqual(group.getAttribute('opacity'), '.7');
  assert.match(element(output, 'original').getAttribute('class')!, /omi-vector-root-1/);
});

test('presentation resolution follows CSS specificity, important priority, inheritance and local group effects', () => {
  const source = svg('<style>path{fill:red;stroke:orange} .paint{fill:blue} #child{fill:purple!important}' +
    'g > path.paint{stroke:green} :root{font-size:20px;fill:currentColor;color:#102030}</style>' +
    '<g id="parent" opacity=".4" filter="url(#f)" font-size="150%" style="font-weight:bold;letter-spacing:0.2em">' +
    '<path id="child" class="paint" fill="yellow" style="fill:pink!important;stroke-width:2" d="M0 0L10 10"/>' +
    '<text id="label" style="font-size:2em;font-weight:lighter;fill:inherit">Á</text></g>' +
    '<defs><filter id="f"><feColorMatrix type="saturate" values="0"/></filter></defs>');
  const styles = resolveSvgPresentations(bytes(source));
  assert.equal(styles.child!.fill, 'pink');
  assert.equal(styles.child!.stroke, 'green');
  assert.equal(styles.child!['font-size'], '30px');
  assert.equal(styles.child!['letter-spacing'], '6px');
  assert.equal(styles.child!.opacity, undefined);
  assert.equal(styles.child!.filter, undefined);
  assert.equal(styles.parent!.opacity, '.4');
  assert.equal(styles.parent!.filter, 'url(#f)');
  assert.equal(styles.label!['font-size'], '60px');
  assert.equal(styles.label!['font-weight'], '400');
  assert.equal(styles.label!.fill, '#102030');
  assert.deepEqual(resolveSvgPresentation(bytes(source), 'label'), styles.label);
  assert.throws(() => resolveSvgPresentation(bytes(source), 'missing'), ImageEditingError);
  const currentColor = resolveSvgPresentation(bytes(svg('<g color="red" fill="currentColor"><rect id="child" color="blue" width="10" height="10"/></g>')), 'child');
  assert.equal(currentColor.fill, 'blue', 'Inherited currentColor must use the child color, not the parent color.');
});

test('valid SVG path command families, compact coordinates and internal links are admitted', () => {
  const source = svg('<path id="commands" d="M1 2l3-4H5v6C1 2 3 4 5 6s3 4 5 6Q1 2 3 4t5 6A7 8 30 1 0 9 10z"/>' +
    '<text><textPath href="#commands">Text on path</textPath></text><a href="#commands"><title>Local link</title></a>');
  assert.ok(inspectSvgImage(bytes(source)).svg.includes('textPath'));
});

test('active elements, handlers, foreign namespaces and external SVG resources are rejected', () => {
  for (const body of [
    '<script>alert(1)</script>', '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">HTML</div></foreignObject>',
    '<rect width="10" height="10" onload="alert(1)"/>', '<animate attributeName="fill" values="red;blue"/>',
    '<image href="https://example.test/a.png"/>', '<image href="//example.test/a.png"/>',
    '<use href="file:///private.svg#shape"/>', '<use href="data:image/svg+xml;base64,PHN2Zy8+"/>',
    '<a href="javascript:alert(1)"><rect width="10" height="10"/></a>',
    '<rect xml:base="https://example.test/"/>', '<g xmlns="urn:not-svg"><path d="M0 0L1 1"/></g>',
    '<rect style="fill:url(https://example.test/fill.svg#g)"/>',
    '<image href="data:image/svg+xml;base64,PHN2Zy8+"/>',
  ]) rejected(svg(body), 'unsupported-format');
});

test('CSS imports, font loading, escaped URLs, conditional styling and unsupported selectors fail explicitly', () => {
  for (const body of [
    '<style>@import "https://example.test/style.css";</style>',
    '<style>@font-face{font-family:Remote;src:url(https://example.test/font.woff)}</style>',
    '<style>path{fill:u\\72l(https://example.test/p.svg)}</style>',
    '<style>path:hover{fill:red}</style>', '<style>[id]{fill:red}</style>',
    '<style media="print">path{fill:red}</style>',
    '<rect style="background-image:url(https://example.test/p.png)"/>',
    '<rect fill="url(&#104;ttps://example.test/p.svg#g)"/>',
    '<rect style="fill:var(--external)"/>', '<rect style="behavior:expression(alert(1))"/>',
  ]) rejected(svg(body), 'unsupported-format');
});

test('XML entities, declarations, processing instructions and malformed UTF-8 cannot reach a renderer', () => {
  rejected(`<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg('<text>&x;</text>')}`, 'unsupported-format');
  rejected(`<?xml-stylesheet href="https://example.test/remote.css"?>${svg()}`, 'unsupported-format');
  rejected(svg('<text>&unknown;</text>'), 'invalid-source');
  rejected('<svg xmlns="http://www.w3.org/2000/svg"><path></svg>', 'invalid-source');
  rejected(svg('<g><![CDATA[unexpected graphic text]]></g>'), 'invalid-source');
  rejected('<svg/>', 'invalid-source');
  assert.throws(() => inspectSvgImage(new Uint8Array([0xff, 0xfe, 0x3c, 0x3e])), ImageEditingError);
  assert.equal(inspectSvgImage(bytes(`<?xml version="1.0" encoding="UTF-8"?>${svg()}`)).width, 80);
});

test('dangling, incompatible, ambiguous and recursively expanded references are rejected', () => {
  for (const body of [
    '<use href="#missing"/>', '<rect id="same"/><circle id="same"/>',
    '<rect id="r"/><path fill="url(#r)" d="M0 0L1 1"/>',
    '<use id="a" href="#a"/>', '<use id="a" href="#b"/><use id="b" href="#a"/>',
    '<g id="ancestor"><use href="#ancestor"/></g>',
    '<defs><linearGradient id="a" href="#b"/><linearGradient id="b" href="#a"/></defs>',
    '<defs><pattern id="tile" width="1" height="1"><rect fill="url(#tile)"/></pattern></defs>',
    '<style>.loop{filter:url(#f)}</style><filter id="f"><feImage class="loop" href="#r"/></filter><rect id="r"/>',
    '<rect id="r"/><rect id="s"/><use xmlns:xlink="http://www.w3.org/1999/xlink" href="#r" xlink:href="#s"/>',
  ]) rejected(svg(body), 'invalid-source');
  const definitions = ['<g id="g0"><path d="M0 0L1 1"/></g>'];
  for (let index = 1; index < 17; index++) definitions.push(`<g id="g${index}"><use href="#g${index - 1}"/><use href="#g${index - 1}"/></g>`);
  rejected(svg(`<defs>${definitions.join('')}</defs><use href="#g16"/>`), 'source-limit');
  rejected(svg('<defs><pattern id="tile" width="1" height="1"><rect width="1" height="1"/></pattern></defs><rect width="10" height="10"/>',
    'width="80" height="40" fill="url(#tile)"'), 'invalid-source');
  rejected(svg('<style>svg{marker-start:url(#arrow)}</style><defs><marker id="arrow" markerWidth="10" markerHeight="10"><path d="M0 0L10 5 0 10Z"/></marker></defs>'), 'invalid-source');
});

test('nested viewports and all attribute or CSS geometry must remain finite and bounded', () => {
  for (const body of [
    '<svg viewBox="0 0 0 10"/>', '<symbol viewBox="0 0 10 -1"/>', '<g transform="scale(1e99)"/>',
    '<rect style="stroke-width:1e99"/>', '<g style="transform:scale(1e99)"/>',
    '<path d="M0 0A1 1 0 2 0 3 4"/>', '<path d="M0 0C1 2 3"/>',
    '<polyline points="1 2 3"/>', '<svg preserveAspectRatio="invalid"/>',
  ]) rejected(svg(body), 'invalid-source');
  rejected(svg('', 'width="0" height="40"'), 'invalid-source');
  rejected(svg('', 'width="8000" height="8000"'), 'source-limit');
});

test('CSS transforms use CSS units and separators while SVG attributes retain their own grammar', () => {
  const source = svg('<g transform="translate(10 20) rotate(45)"/>' +
    '<g id="css" style="transform:matrix(1,0,0,1,10,20) rotate(45deg) translateX(1in)"/>');
  assert.equal(resolveSvgPresentation(bytes(source), 'css').transform,
    'matrix(1,0,0,1,10,20) rotate(45deg) translateX(1in)');
  for (const transform of ['matrix(1 0 0 1 10 20)', 'translate(10 20)', 'translate(10)', 'rotate(45)',
    'scale(1 2)', 'matrix(1,0,0,1,10px,20)', 'translateX(1e6in)']) {
    rejected(svg(`<g style="transform:${transform}"/>`), 'invalid-source');
  }
});

test('markup depth, document bytes and path complexity have deterministic admission limits', () => {
  rejected(svg('<g>'.repeat(50) + '<path d="M0 0L1 1"/>' + '</g>'.repeat(50)), 'source-limit');
  rejected(svg('<rect/>'.repeat(16_384)), 'source-limit');
  rejected(svg(`<path d="M0 0${'L1 1'.repeat(33_334)}"/>`), 'source-limit');
  const oversized = new Uint8Array(SVG_IMAGE_MAX_SOURCE_BYTES + 1);
  assert.throws(() => inspectSvgImage(oversized), (error: unknown) => error instanceof ImageEditingError && error.code === 'source-limit');
});

test('filter inputs, finite regions, kernel work and tile expansion are bounded before rendering', () => {
  const invalidSources: [string, string][] = [
    ['<filter><feBlend in="future"/></filter>', 'invalid-source'],
    ['<filter width="10000%"><feGaussianBlur stdDeviation="1"/></filter>', 'source-limit'],
    ['<filter><feGaussianBlur stdDeviation="129"/></filter>', 'source-limit'],
    ['<filter><feTurbulence numOctaves="5"/></filter>', 'source-limit'],
    ['<filter><feConvolveMatrix order="10" kernelMatrix="1"/></filter>', 'source-limit'],
    ['<filter><feConvolveMatrix order="3" kernelMatrix="1 2"/></filter>', 'invalid-source'],
    [`<filter>${'<feOffset dx="1"/>'.repeat(65)}</filter>`, 'source-limit'],
    ['<defs><pattern id="tile" width=".000001" height=".000001"><rect width="1" height="1"/></pattern></defs>', 'source-limit'],
  ];
  for (const [body, code] of invalidSources) rejected(svg(body), code);
  rejected(svg(`<filter>${'<feGaussianBlur/>'.repeat(6)}</filter>`,
    'width="8000" height="4000"'), 'source-limit');
  rejected(svg('<defs><filter id="shared"><feGaussianBlur stdDeviation="3"/></filter></defs>' +
    '<rect width="2000" height="1000" filter="url(#shared)"/>'.repeat(100), 'width="2000" height="1000"'), 'source-limit');
  rejected(svg('<defs><pattern id="tile" width="1" height="1" patternTransform="scale(.000001)"><rect width="1" height="1"/></pattern></defs>'), 'source-limit');
});

test('embedded raster MIME, intrinsic dimensions, data completeness and animation are checked', () => {
  rejected(svg(`<image href="data:image/jpeg;base64,${png}"/>`), 'invalid-source');
  rejected(svg('<image href="data:image/png;base64,AAAA"/>'), 'invalid-source');
  rejected(svg('<image href="data:image/png;base64,abc"/>'), 'unsupported-format');
  const image = Uint8Array.from(atob(png), character => character.charCodeAt(0));
  new DataView(image.buffer).setUint32(16, 50_000_000);
  const huge = Buffer.from(image).toString('base64');
  rejected(svg(`<image href="data:image/png;base64,${huge}"/>`), 'source-limit');
  const animated = Uint8Array.from(atob(png), character => character.charCodeAt(0));
  animated.set(encoder.encode('acTL'), 37);
  rejected(svg(`<image href="data:image/png;base64,${Buffer.from(animated).toString('base64')}"/>`), 'unsupported-format');
});

test('generated source/filter identifiers do not collide with author identifiers', async () => {
  const source = svg('<g id="omi-vector-source"><rect id="omi-vector-tones" width="80" height="40"/></g>');
  const output = await renderEditedSvg(bytes(source), recipe({ grayscale: true })).blob.text();
  const ids = Array.from(document(output).getElementsByTagName('*')).map(item => item.getAttribute('id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('omi-vector-source-1'));
  assert.ok(ids.includes('omi-vector-tones-1'));
  assert.equal(element(output, 'omi-vector-tones').localName, 'rect');
});

test('edited derivatives stay admissible across successive edits without losing authoring nodes', async () => {
  let source = svg('<g id="art"><path id="path" d="M10 20H90V60H10Z"/>' +
    '<text id="text" x="12" y="35" style="font-size:12px!important">Árvíz</text></g>');
  for (const edits of [recipe({ rotation: 90 }), recipe({ brightness: 10, outputWidth: 400 }), recipe({ flipX: true })]) {
    source = await renderEditedSvg(bytes(source), edits).blob.text();
    inspectSvgImage(bytes(source));
    assert.equal(element(source, 'text').textContent, 'Árvíz');
    assert.equal(element(source, 'path').getAttribute('d'), 'M10 20H90V60H10Z');
    assert.equal(document(source).getElementsByTagName('image').length, 0);
  }
});

test('nonlinear raster tone cannot silently become an SVG color matrix', () => {
  assert.throws(() => renderEditedSvg(bytes(svg()), recipe({ tone: { ...DEFAULT_RASTER_TONE, gamma: 2 } })),
    (error: unknown) => error instanceof ImageEditingError && error.code === 'invalid-recipe');
});
