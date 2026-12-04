import assert from 'node:assert/strict';
import test from 'node:test';
import { frameColorInventory, frameInkColorPatch, matchingFrameInk } from '../src/model/publicationFrameColors.ts';
import { defaultPrintProductionSettings, validatePrintProductionSettings, cmykScreenPreview, type PrintInk } from '../src/model/printProduction.ts';
import { regularFramePolygon, scalePublicationFrame, rotatePublicationFrame, mirrorFrameOutline } from '../src/model/publicationFrameTransforms.ts';
import {
  createFrameLayout, duplicateFrameStyle, frameStyleUsage, replaceAndRemoveFrameStyle, DEFAULT_FRAME_STYLE, FRAME_LAYOUT_EXTENSION, flowFrameStories, frameLineIntervals,
  frameStyle, frameDisplayText, getFrameLayout, linkFrames, RECTANGLE_POINTS, removeFrame, reorderFrameLayer, unlinkFrames, validateFrameLayout,
  type PublicationFrame, type PublicationFrameLayout,
} from '../src/model/publicationFrames.ts';
import { collectFrameLayoutIssues, frameEnvelopeOutsidePage, summarizeLayoutIssues, collectFrameImageIssues, estimateFrameImageDpi } from '../src/model/publicationLayoutDiagnostics.ts';
import { inspectFrameImage, type FrameImageEvidence } from '../src/services/frameImagePreflight.ts';
import { renderFrameDocument } from '../src/services/publicationFrameRendering.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
function frame(id: string, storyId: string): PublicationFrame {
  return { id, name: id, kind: 'text', page: 0, xMm: 10, yMm: 10, widthMm: 35, heightMm: 25,
    rotation: 0, shape: 'rectangle', points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default', storyId };
}
function fixture(): PublicationFrameLayout {
  const value = createFrameLayout();
  value.stories = [{ id: 'story-a', name: 'A', text: 'Words flow through linked frames. '.repeat(8) }, { id: 'story-b', name: 'B', text: 'Tail paragraph.\n👩🏽‍💻 é final text.' }];
  value.frames = [frame('a', 'story-a'), { ...frame('b', 'story-b'), xMm: 55 }]; return value;
}
const measure = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;

test('link/unlink preserve every character and keep a single chain per story', () => {
  const layout = fixture(); const joinedText = layout.stories.map((item) => item.text).join('');
  const linked = linkFrames(layout, 'a', 'b');
  assert.equal(layout.stories.length, 2); assert.equal(linked.stories.length, 1);
  const flowed = flowFrameStories(linked, measure);
  assert.ok(flowed.frames[0]!.end > 0);
  assert.equal(flowed.frames[1]!.start, flowed.frames[0]!.end);
  const split = unlinkFrames(linked, 'a', flowed.frames[0]!.end, 'split');
  assert.equal(split.stories.map((item) => item.text).join(''), joinedText);
  assert.equal(split.frames[0]!.nextFrameId, undefined); assert.equal(split.frames[1]!.storyId, 'split');
  assert.equal(linkFrames(split, 'a', 'b').stories[0]!.text, joinedText);
});
test('cycles, invalid links and disconnected stories are rejected', () => {
  const layout = linkFrames(fixture(), 'a', 'b');
  assert.throws(() => linkFrames(layout, 'b', 'a'));
  const cyclic = structuredClone(layout); cyclic.frames[1]!.nextFrameId = 'a';
  assert.throws(() => validateFrameLayout(cyclic), /cyclic/);
  const disconnected = structuredClone(layout); delete disconnected.frames[0]!.nextFrameId;
  assert.throws(() => validateFrameLayout(disconnected), /disconnected/);
  const bad = structuredClone(layout); bad.frames[0]!.rotation = NaN;
  assert.throws(() => validateFrameLayout(bad), /invalid frame/);
});
test('shared formatting cascades while local overrides stay local', () => {
  const layout = fixture(); layout.styles[0]!.properties.fontSizePt = 13;
  layout.frames[1]!.overrides = { fontSizePt: 9, color: '#aabbcc' };
  assert.equal(frameStyle(layout, layout.frames[0]!).fontSizePt, 13);
  assert.equal(frameStyle(layout, layout.frames[1]!).fontSizePt, 9);
  assert.equal(frameStyle(layout, layout.frames[0]!).color, DEFAULT_FRAME_STYLE.color);
});
test('ellipse and concave polygon flow use only intervals inside the complete line band', () => {
  const f = frame('shape', 'story'); f.widthMm = 100; f.heightMm = 100; f.shape = 'ellipse';
  const middle = frameLineIntervals(f, 45, 5, 3)[0]!;
  const top = frameLineIntervals(f, 5, 5, 3)[0]!;
  assert.ok(middle[1] - middle[0] > top[1] - top[0]);
  f.shape = 'polygon'; f.points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 70, y: 100 }, { x: 70, y: 30 }, { x: 30, y: 30 }, { x: 30, y: 100 }, { x: 0, y: 100 }];
  assert.deepEqual(frameLineIntervals(f, 50, 5, 2), [[2, 28], [72, 98]]);
  assert.deepEqual(frameLineIntervals(f, 98, 5, 2), []);
});
test('flow offsets stay on grapheme boundaries and no text disappears on overflow or deletion', () => {
  const layout = fixture(); layout.stories = [{ id: 'emoji', name: 'Emoji', text: '👩🏽‍💻é'.repeat(200) }];
  layout.frames = [{ ...frame('a', 'emoji'), widthMm: 8 }];
  const flow = flowFrameStories(layout, measure);
  const boundaries = new Set([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(layout.stories[0]!.text)].map((item) => item.index));
  assert.ok(flow.overflow.length);
  for (const line of flow.frames[0]!.lines) assert.ok(boundaries.has(line.start));
  const removed = removeFrame(layout, 'a');
  assert.equal(removed.stories[0]!.text, layout.stories[0]!.text);
  assert.equal(flowFrameStories(removed, measure).overflow[0]!.offset, 0);
});
test('frame state, styles, polygon points and chain links survive canonical OMI save/reopen', () => {
  const manuscript = createVersionedTestManuscript(); const layout = linkFrames(fixture(), 'a', 'b');
  layout.frames[0]!.rotation = 37.5; layout.frames[0]!.shape = 'polygon';
  manuscript.extensions = { ...manuscript.extensions, [FRAME_LAYOUT_EXTENSION]: layout };
  assert.deepEqual(getFrameLayout(parseOmiJson(serializeOmiJson(manuscript))), layout);
  const broken = JSON.parse(serializeOmiJson(manuscript)); broken.extensions[FRAME_LAYOUT_EXTENSION].frames[0].nextFrameId = 'missing';
  assert.throws(() => parseOmiJson(JSON.stringify(broken)), /invalid frame link/);
});
test('frame HTML keeps arbitrary angles and independent pages; overset output is blocked', () => {
  const layout = fixture(); layout.stories.forEach((item) => { item.text = 'Short text.'; });
  layout.frames[0]!.rotation = 23.75; layout.page.count = 2; layout.frames[1]!.page = 1;
  const html = renderFrameDocument(layout, flowFrameStories(layout, measure), new Map(), 'Title <unsafe>');
  assert.match(html, /rotate\(23.75deg\)/); assert.match(html, /Title &lt;unsafe&gt;/);
  assert.equal((html.match(/<section class="omi-frame-page"/g) ?? []).length, 2);
  const overset = fixture();
  assert.throws(() => renderFrameDocument(overset, flowFrameStories(overset, measure), new Map(), 'X'), /overflow/);
});

test('font names and titles cannot escape frame export markup', () => {
  const layout = fixture(); layout.stories.forEach((story) => { story.text = 'Safe text.'; });
  layout.styles[0]!.properties.fontFamily = '</style><script>alert(1)</script>';
  const html = renderFrameDocument(layout, flowFrameStories(layout, measure), new Map(), '<img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<script|<img src=x/);
  assert.match(html, /&lt;img/);
});

test('tabs have consistent measured/display width without changing stored story text', () => {
  const layout = fixture(); layout.stories = [{ id: 'tabs', name: 'Tabs', text: 'Alpha\tBeta' }];
  layout.frames = [{ ...frame('tabs-frame', 'tabs'), widthMm: 100 }];
  const flow = flowFrameStories(layout, measure);
  assert.equal(flow.frames[0]!.lines[0]!.text, 'Alpha\tBeta');
  assert.equal(frameDisplayText(flow.frames[0]!.lines[0]!.text), 'Alpha    Beta');
  assert.equal(flow.overflow.length, 0);
});


test('frame layers stay page-local and preserve linked text flow through OMI and print HTML', () => {
  const layout = linkFrames(fixture(), 'a', 'b');
  layout.stories[0]!.text = 'A short linked story.';
  layout.page.count = 2;
  layout.stories.push({ id: 'other-story', name: 'Other page', text: 'Other page.' });
  layout.frames.splice(1, 0, { ...frame('other', 'other-story'), page: 1 });
  const original = structuredClone(layout);
  const before = flowFrameStories(layout, measure);
  const reordered = reorderFrameLayer(layout, 'b', 0);
  assert.deepEqual(reordered.frames.map((frame) => frame.id), ['b', 'other', 'a']);
  assert.deepEqual(layout, original);
  assert.deepEqual(reordered.stories, original.stories);
  for (const item of reordered.frames) assert.deepEqual(item, original.frames.find((frame) => frame.id === item.id));
  const after = flowFrameStories(reordered, measure);
  for (const item of before.frames) assert.deepEqual(after.frames.find((frame) => frame.frameId === item.frameId), item);
  const manuscript = createVersionedTestManuscript();
  manuscript.extensions = { [FRAME_LAYOUT_EXTENSION]: reordered };
  const restored = getFrameLayout(parseOmiJson(serializeOmiJson(manuscript)))!;
  assert.deepEqual(restored, reordered);
  const html = renderFrameDocument(restored, flowFrameStories(restored, measure), new Map(), 'Layered publication');
  assert.ok(html.indexOf('data-frame-id="b"') < html.indexOf('data-frame-id="a"'));
  assert.ok(html.indexOf('data-frame-id="a"') < html.indexOf('data-frame-id="other"'));
  assert.deepEqual(reorderFrameLayer(reordered, 'b', 1).frames.map((frame) => frame.id), ['a', 'other', 'b']);
  assert.throws(() => reorderFrameLayer(layout, 'other', 1));
});

test('justification expands measured word spaces except at paragraph endings', () => {
  const layout = createFrameLayout();
  layout.styles[0]!.properties = { ...DEFAULT_FRAME_STYLE, alignment: 'justify', paddingMm: 0, lineHeightPt: 12 };
  layout.stories = [{ id: 'j', name: 'J', text: 'One two three four five.\nLast line.' }];
  layout.frames = [{ ...frame('j-frame', 'j'), widthMm: 16, heightMm: 100 }];
  const lines = flowFrameStories(layout, measure).frames[0]!.lines;
  const stretched = lines.find((line) => line.wordSpacingMm)!;
  assert.ok(stretched);
  const visible = stretched.text.trimEnd();
  assert.ok(Math.abs(measure(visible) + (visible.match(/ /g) ?? []).length * stretched.wordSpacingMm! - stretched.width) < 0.00001);
  assert.equal(lines.at(-1)!.wordSpacingMm, undefined);
  assert.equal(lines.find((line) => line.text.endsWith('five.'))!.wordSpacingMm, undefined);
  validateFrameLayout(layout);
});

test('language-pattern frame breaks add only painted hyphens and retain source offsets', async () => {
  const { prepareFrameHyphenation } = await import('../src/services/publicationFrameRendering.ts');
  const { frameLineDisplayText } = await import('../src/model/publicationFrames.ts');
  const { printHyphenationBreaks } = await import('../src/services/printHyphenation.ts');
  const layout = createFrameLayout();
  layout.styles[0]!.properties = { ...DEFAULT_FRAME_STYLE, paddingMm: 0, lineHeightPt: 12 };
  const word = 'megszentségteleníthetetlenségeskedéseitekért';
  layout.stories = [{ id: 'hu', name: 'Hungarian', text: word }];
  layout.frames = [{ ...frame('hu-frame', 'hu'), widthMm: 12, heightMm: 100 }];
  const before = JSON.stringify(layout);
  const options = await prepareFrameHyphenation(layout, 'hu-HU');
  const flow = flowFrameStories(layout, measure, options);
  const lines = flow.frames[0]!.lines;
  assert.equal(flow.overflow.length, 0);
  assert.ok(lines.some((line) => line.hyphenated));
  assert.equal(lines.map((line) => line.text).join(''), word);
  const allowed = printHyphenationBreaks(word, 'hu-HU');
  assert.ok(allowed.length > 0);
  const first = lines[0]!;
  assert.ok(allowed.includes(first.end));
  for (const line of lines) if (line.hyphenated) assert.ok(allowed.includes(line.end));
  assert.equal(frameLineDisplayText(first), first.text + '-');
  assert.ok(measure(frameLineDisplayText(first)) <= first.width);
  assert.equal(JSON.stringify(layout), before);
  const html = renderFrameDocument(layout, flow, new Map(), 'Hungarian', 'hu-HU');
  assert.match(html, /data-hyphenated="true"/);
  assert.match(html, /lang="hu-HU"/);
  layout.styles[0]!.properties.hyphenation = false;
  assert.equal(flowFrameStories(layout, measure, options).frames[0]!.lines.some((line) => line.hyphenated), false);
  layout.styles[0]!.properties.hyphenation = true;
  assert.equal(flowFrameStories(layout, measure, { ...options, language: 'und' }).frames[0]!.lines.some((line) => line.hyphenated), false);
});

test('local frame language overrides the document language and survives OMI round-trip', async () => {
  const { prepareFrameHyphenation } = await import('../src/services/publicationFrameRendering.ts');
  const layout = createFrameLayout();
  layout.styles[0]!.properties = { ...DEFAULT_FRAME_STYLE, paddingMm: 0, lineHeightPt: 12 };
  layout.stories = [{ id: 's', name: 'S', text: 'megszentségteleníthetetlenségeskedéseitekért' }];
  layout.frames = [{ ...frame('f', 's'), widthMm: 12, heightMm: 100, overrides: { language: 'hu-HU', hyphenation: true, alignment: 'justify' } }];
  const options = await prepareFrameHyphenation(layout, 'und');
  assert.ok(flowFrameStories(layout, measure, options).frames[0]!.lines.some((line) => line.hyphenated));
  const manuscript = createVersionedTestManuscript();
  manuscript.extensions = { ...manuscript.extensions, [FRAME_LAYOUT_EXTENSION]: layout };
  const restored = getFrameLayout(parseOmiJson(serializeOmiJson(manuscript)))!;
  assert.deepEqual(restored.frames[0]!.overrides, layout.frames[0]!.overrides);
  const invalid = structuredClone(layout);
  invalid.frames[0]!.overrides!.language = '<script>';
  assert.throws(() => validateFrameLayout(invalid), /invalid frame/);
});


test('centered and right-aligned hyphenated lines include the printed hyphen in their fit', async () => {
  const { prepareFrameHyphenation } = await import('../src/services/publicationFrameRendering.ts');
  const { frameLineDisplayText } = await import('../src/model/publicationFrames.ts');
  for (const alignment of ['center', 'right'] as const) {
    const layout = createFrameLayout();
    layout.styles[0]!.properties = { ...DEFAULT_FRAME_STYLE, alignment, paddingMm: 0 };
    layout.stories = [{ id: 's', name: 'S', text: 'megszentségteleníthetetlenségeskedéseitekért' }];
    layout.frames = [{ ...frame('f', 's'), widthMm: 12, heightMm: 100 }];
    const options = await prepareFrameHyphenation(layout, 'hu');
    const lines = flowFrameStories(layout, measure, options).frames[0]!.lines;
    assert.ok(lines.some((line) => line.hyphenated));
    for (const line of lines) assert.ok(line.x + measure(frameLineDisplayText(line)) <= 12 + .00001);
  }
});


test('live preflight uses measured story tails and identifies missing graphics and rotated frame envelopes', () => {
  const layout = fixture();
  layout.frames.push({ ...frame('graphic', 'story-a'), kind: 'graphic', storyId: undefined, sourceBlockId: 'missing', xMm: 145 });
  const result = collectFrameLayoutIssues(layout, flowFrameStories(layout, measure), new Set(), {
    overflow: 'overflow', missingGraphic: 'missing', outsidePage: 'outside',
  });
  assert.ok(result.some(issue => issue.code === 'story-overflow' && issue.severity === 'error' && issue.frameId === 'a' && issue.pageIndex === 0));
  assert.ok(result.some(issue => issue.code === 'missing-graphic' && issue.frameId === 'graphic' && issue.severity === 'error'));
  assert.ok(result.some(issue => issue.code === 'frame-outside-page' && issue.frameId === 'graphic' && issue.severity === 'warning'));
  const repaired = { ...layout, frames: layout.frames.map(item => item.id === 'graphic' ? { ...item, xMm: 20 } : item) };
  assert.ok(!collectFrameLayoutIssues(repaired, flowFrameStories(repaired, measure), new Set(['missing']), {
    overflow: 'overflow', missingGraphic: 'missing', outsidePage: 'outside',
  }).some(issue => issue.frameId === 'graphic'));
  assert.equal(frameEnvelopeOutsidePage({ ...frame('rotated', 'story-a'), xMm: 1, yMm: 1, widthMm: 20, heightMm: 20, rotation: 45 }, 150, 240), true);
  assert.equal(frameEnvelopeOutsidePage({ ...frame('edge', 'story-a'), xMm: 0, yMm: 0, widthMm: 150, heightMm: 240 }, 150, 240), false);
  assert.deepEqual(summarizeLayoutIssues([
    { id: 'legacy', message: 'legacy warning' },
    { id: 'error', message: 'error', severity: 'error' },
    { id: 'info', message: 'info', severity: 'info' },
  ]), { error: 1, warning: 1, info: 1 });
});

test('unplaced text has no invented frame or page location', () => {
  const layout = fixture();
  layout.frames = layout.frames.filter(item => item.storyId !== 'story-a');
  const issue = collectFrameLayoutIssues(layout, flowFrameStories(layout, measure), new Set(), {
    overflow: 'overflow', missingGraphic: 'missing', outsidePage: 'outside',
  }).find(item => item.storyId === 'story-a');
  assert.equal(issue?.severity, 'error');
  assert.equal(issue?.frameId, undefined);
  assert.equal(issue?.pageIndex, undefined);
});


test('original raster header evidence is independent of preview dimensions and rejects missing local assets', async () => {
  const png = Buffer.alloc(24);
  png.set([137,80,78,71,13,10,26,10],0);
  png.writeUInt32BE(13,8); png.write('IHDR',12);
  png.writeUInt32BE(1200,16); png.writeUInt32BE(600,20);
  const image = { kind: 'image' as const, mediaType: 'image/png', alt: '', src: 'data:image/png;base64,' + png.toString('base64'), width: 10, height: 10 };
  assert.deepEqual(await inspectFrameImage('doc',image), { status: 'measured', pixels: { width: 1200, height: 600 }, orientationUncertain: true });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, assetId: 'original' }, async (doc,id) => {
    assert.equal(doc,'doc'); assert.equal(id,'original'); return png;
  }), { status: 'measured', pixels: { width: 1200, height: 600 }, orientationUncertain: true });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, assetId: 'original' }, async () => undefined), { status: 'missing' });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, assetId: 'original' }, async () => { throw new Error('unavailable'); }), { status: 'unavailable' });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, src: 'https://example.invalid/image.png' }), { status: 'unmeasured' });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, src: '' }), { status: 'missing' });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, mediaType: 'image/jpeg' }), { status: 'unmeasured' });
  assert.deepEqual(await inspectFrameImage('doc', { ...image, mediaType: 'image/svg+xml', src: 'data:image/svg+xml,%3Csvg%2F%3E' }), { status: 'vector' });
});

test('frame image DPI follows contain geometry, nonuniform scaling and conservative orientation', () => {
  const imageFrame: PublicationFrame = { ...frame('image','story-a'), kind: 'graphic', storyId: undefined, sourceBlockId: 'source', widthMm: 101.6, heightMm: 50.8 };
  const pixels = {width:1200,height:600};
  assert.ok(Math.abs(estimateFrameImageDpi(imageFrame,pixels)! - 300) < 1e-8);
  assert.ok(Math.abs(estimateFrameImageDpi({...imageFrame, rotation: 90},pixels)! - 300) < 1e-8);
  assert.ok(Math.abs(estimateFrameImageDpi({...imageFrame, heightMm: 101.6},pixels,true)! - 300) < 1e-8);
  const stretched = { ...imageFrame, graphicTransform: { widthMm: 203.2, heightMm: 50.8,
    intrinsicWidthMm: 101.6, intrinsicHeightMm: 50.8, offsetXMm: 0, offsetYMm: 0, rotation: 0, keepAspectRatio: false } };
  assert.ok(Math.abs(estimateFrameImageDpi(stretched,pixels)! - 150) < 1e-8);
  const layout = { ...fixture(), frames: [stretched] };
  const copy = {imageMissing:'missing',imageUnmeasured:'unknown',imageLowDpi:'{dpi} of {min}'};
  const measured = new Map<string,FrameImageEvidence>([['source',{status:'measured',pixels,orientationUncertain:false}]]);
  assert.equal(collectFrameImageIssues(layout,measured,200,new Set(),copy)[0]?.code,'image-low-dpi');
  assert.equal(collectFrameImageIssues(layout,measured,100,new Set(),copy).length,0);
  assert.equal(collectFrameImageIssues(layout,measured,null,new Set(),copy).length,0);
  assert.equal(collectFrameImageIssues(layout,measured,200,new Set(['source']),copy)[0]?.code,'image-unmeasured');
  assert.equal(collectFrameImageIssues(layout,new Map([['source',{status:'missing'}]]),null,new Set(),copy)[0]?.code,'image-source-missing');
  assert.equal(collectFrameImageIssues(layout,new Map([['source',{status:'vector'}]]),200,new Set(),copy).length,0);
});


test('object style duplication and replacement preserve frame appearance, content and identity', () => {
  const original = linkFrames(fixture(), 'a', 'b');
  const layout = duplicateFrameStyle(original, 'frame-style-default', 'alternate', 'Alternate');
  layout.styles[1]!.properties.color = '#aabbcc';
  layout.styles[1]!.properties.fontSizePt = 12;
  layout.frames[1]!.overrides = { color: '#112233' };
  const before = structuredClone(layout);
  assert.deepEqual([...frameStyleUsage(layout)], [['frame-style-default', 2], ['alternate', 0]]);
  const next = replaceAndRemoveFrameStyle(layout, 'frame-style-default', 'alternate');
  assert.equal(next.styles.length, 1);
  assert.deepEqual(next.frames.map(frame => frameStyle(next, frame)), before.frames.map(frame => frameStyle(before, frame)));
  assert.deepEqual(next.stories, before.stories);
  assert.deepEqual(next.frames.map(({ styleId: _style, overrides: _overrides, ...frame }) => frame), before.frames.map(({ styleId: _style, overrides: _overrides, ...frame }) => frame));
  assert.deepEqual(layout, before);
  validateFrameLayout(next);
  const manuscript = createVersionedTestManuscript();
  manuscript.extensions = { [FRAME_LAYOUT_EXTENSION]: next };
  assert.deepEqual(getFrameLayout(parseOmiJson(serializeOmiJson(manuscript)))?.frames.map(frame => frame.styleId), ['alternate', 'alternate']);
  assert.throws(() => duplicateFrameStyle(layout, 'missing', 'x', 'X'));
  assert.throws(() => duplicateFrameStyle(layout, 'alternate', 'alternate', 'Duplicate ID'));
  assert.throws(() => replaceAndRemoveFrameStyle(layout, 'alternate', 'alternate'));
  layout.styles[1]!.properties.hyphenation = true;
  assert.throws(() => replaceAndRemoveFrameStyle(layout, 'frame-style-default', 'alternate'));
});


test('DTP-09 scaling preserves the selected rotated anchor and frame identity', () => {
  const layout = fixture();
  const original = { ...layout.frames[0]!, rotation: 37 };
  function point(f: PublicationFrame, coefficient: number) {
    const radians = f.rotation * Math.PI / 180;
    return [
      f.xMm + f.widthMm / 2 + coefficient * (f.widthMm * Math.cos(radians) - f.heightMm * Math.sin(radians)),
      f.yMm + f.heightMm / 2 + coefficient * (f.widthMm * Math.sin(radians) + f.heightMm * Math.cos(radians)),
    ];
  }
  for (const [anchor, coefficient] of [['top-left', -0.5], ['center', 0], ['bottom-right', 0.5]] as const) {
    const scaled = { ...original, ...scalePublicationFrame(original, 1.5, anchor) };
    point(original, coefficient).forEach((value, i) => assert.ok(Math.abs(value - point(scaled, coefficient)[i]!) < 1e-9));
    assert.equal(scaled.widthMm, original.widthMm * 1.5);
    assert.equal(scaled.heightMm, original.heightMm * 1.5);
    assert.equal(scaled.storyId, original.storyId);
    assert.deepEqual(scaled.points, original.points);
    validateFrameLayout({ ...layout, frames: [scaled, layout.frames[1]!] });
  }
  for (const factor of [0, -1, NaN, Infinity, 1000]) assert.throws(() => scalePublicationFrame(original, factor, 'center'));
  assert.equal(rotatePublicationFrame({ ...original, rotation: 0 }, -90).rotation, 270);
  assert.equal(rotatePublicationFrame({ ...original, rotation: 270 }, 90).rotation, 0);
});

test('DTP-09 regular polygon and outline mirroring use the existing export geometry', () => {
  for (const sides of [3, 5, 6, 8, 128]) {
    const points = regularFramePolygon(sides);
    assert.equal(points.length, sides);
    assert.ok(points.every(p => p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100));
    const layout = fixture();
    const original = { ...layout.frames[0]!, shape: 'polygon' as const, points };
    const mirrored = { ...original, points: mirrorFrameOutline(original, 'horizontal') };
    const restored = mirrorFrameOutline(mirrored, 'horizontal');
    restored.forEach((p, i) => assert.ok(Math.abs(p.x - points[i]!.x) < 1e-9 && p.y === points[i]!.y));
    const next = { ...layout, frames: [mirrored, layout.frames[1]!] };
    validateFrameLayout(next);
    assert.deepEqual(next.stories, layout.stories);
  }
  for (const sides of [2, 129, 3.5, NaN]) assert.throws(() => regularFramePolygon(sides));
});


test('DTP-10 ink swatches assign exact source RGB and inventory effective frame properties', () => {
  const ink: PrintInk = { name: 'Journal ink', kind: 'spot', sourceRgb: '#123ABC', cmyk: [0, 100, 50, 0], overprint: true };
  const settings = { ...defaultPrintProductionSettings(), inks: [ink] };
  validatePrintProductionSettings(settings);
  assert.equal(matchingFrameInk('#123abc', settings.inks), ink);
  assert.notEqual(cmykScreenPreview(ink.cmyk), ink.sourceRgb.toLowerCase());
  assert.equal(matchingFrameInk(cmykScreenPreview(ink.cmyk), settings.inks), undefined);
  assert.deepEqual(frameInkColorPatch('fill', ink), { fill: '#123abc' });
  assert.throws(() => frameInkColorPatch('stroke', { ...ink, sourceRgb: 'red' }));
  const layout = fixture();
  layout.styles[0]!.properties.fill = ink.sourceRgb;
  layout.frames[1]!.overrides = { fill: '#ffffff', stroke: '#123abc' };
  const before = structuredClone(layout);
  const inventory = frameColorInventory(layout, settings.inks);
  assert.deepEqual(inventory.find(entry => entry.rgb === '#123abc'), { rgb: '#123abc', color: 0, fill: 1, stroke: 1, ink });
  assert.equal(inventory.find(entry => entry.rgb === '#ffffff')?.fill, 1);
  assert.equal(inventory.reduce((sum, entry) => sum + entry.color + entry.fill + entry.stroke, 0), layout.frames.length * 3);
  assert.deepEqual(layout, before);
  validateFrameLayout(layout);
  assert.equal(frameColorInventory(layout, []).find(entry => entry.rgb === '#123abc')?.ink, undefined);
});
