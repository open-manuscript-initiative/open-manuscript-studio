import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pdfCandidate, pdfPageId, pdfScale, sourceLabel } from '../src/modules/palaeography/pdfPage.ts';
import { knownLeaf, remainingMatches, reviewFits, sameSearch, scanRange, startReport, validRange,
  type PdfMatch } from '../src/modules/palaeography/pdfMatches.ts';
import { lineView, orientedSize, toSource, toView, turn, withRotation } from '../src/modules/palaeography/orientation.ts';
import { lineKeys, linePositions, lineRegion, matchLine, MAX_LINE_KEYS } from '../src/modules/palaeography/lineMatching.ts';
import { composeLine, conflict, propose, startDraft } from '../src/modules/palaeography/lineDraft.ts';
import { applyRows, inkRows, insertCut, lineBands, moveCut, planRows, suggestCuts } from '../src/modules/palaeography/lineGuides.ts';
import { estimateStraightening, flattenedInk, stripPlan, stripTop, stripContains, stripPolygon } from '../src/modules/palaeography/lineStraightening.ts';
import { partAnalysis, partGaps, partSpans } from '../src/modules/palaeography/lineParts.ts';
import { predict, previewDraft, readPart, visualEvidence, wordPairs, type Fragment } from '../src/modules/palaeography/adaptiveReadings.ts';
import { ctc, features, predict as decodeHtr } from '../src/modules/palaeography/htrNetwork.ts';
import { pretrainedModel } from '../src/modules/palaeography/pretrainedHtr.ts';
import { handKey, snapshot, restoreModels, type Models } from '../src/modules/palaeography/htrStorage.ts';
import { regressed, catalog, profiles, profileOf, teachingText, validateModel, weightCount } from '../src/modules/palaeography/htrModel.ts';
import { characterErrors, evaluateHtr, readHtr, trainHtr, type TrainingJob } from '../src/modules/palaeography/htrJobs.ts';
import { learnLetters, letterBudget, spellWord } from '../src/modules/palaeography/letterRecognition.ts';
import { nextReview, reviewedLines, transcribePage, type PageOptions } from '../src/modules/palaeography/pageTranscription.ts';
import { detectRows } from '../src/modules/palaeography/lineDetection.ts';
import { estimateLineCuts } from '../src/modules/palaeography/lineEstimate.ts';
import { insertRows, lineReadings, mergeRows, sameTranscript, splitRow, transcriptText, withTranscript } from '../src/modules/palaeography/transcription.ts';
import { pageInk, findSimilar, sampleInk } from '../src/modules/palaeography/matching.ts';
import { combineProject, emptyProject, parseProject, confirmedKeys, exclusions, mapBox, reviewedExcerpts, searchExamples,
  type PageInfo, type Reading, type TranscriptLine } from '../src/modules/palaeography/model.ts';
import { loadProject, storeProject } from '../src/modules/palaeography/storage.ts';
import { specimenGroups } from '../src/modules/palaeography/specimens.ts';
import { readResearchExcerpts } from '../src/modules/researchModuleProjection.ts';
import { getDisciplineWorkspaceStorageKey } from '../src/modules/disciplineWorkspace.ts';

const first: PageInfo = { name: 'leaf1.png', width: 900, height: 260, sha256: 'a'.repeat(64), source: 'MS 10 · f. 1r' };
const second = { ...first, name: 'leaf2.png', sha256: 'b'.repeat(64), source: 'MS 10 · f. 1v' };
const sampleBox = { x: 16, y: 25, width: 68, height: 33 };
function sheet() {
  const { width, height } = first;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tone = 142 + Math.floor(x * .1);
    rgba.set([tone + 8, tone, tone - 22, 255], (y * width + x) * 4);
  }
  function mark(x: number, y: number, scale: number) {
    for (let i = 0; i < 60 * scale; i++) for (let j = 0; j < 24 * scale; j++) {
      const a = i / scale, b = j / scale;
      if (a < 4 || a > 55 || (a > 20 && a < 25 && b > 5) || (a > 41 && a < 46 && b < 14) ||
        (b > 18 && a < 44) || (b < 4 && a < 13)) {
        const k = ((y + j) * width + x + i) * 4;
        for (let c = 0; c < 3; c++) rgba[k + c] -= 50;
      }
    }
  }
  mark(20, 30, 1); mark(320, 80, 1.18); mark(772, 190, 1);
  // A solid stain of the same size must not be accepted as the sample.
  for (let j = 0; j < 24; j++) for (let i = 0; i < 60; i++) rgba.set([30, 30, 30, 255], ((160 + j) * width + 160 + i) * 4);
  return pageInk({ width, height, rgba, contrast: 18 });
}
const ink = sheet();
const sample = sampleInk(ink, sampleBox)!;
const verified: Reading = { id: 'key-1', page: first.sha256, box: sampleBox, hand: 'A', literal: 'Kglmed',
  expanded: 'Kegyelmed', modern: 'Kegyelmed', alternative: '', note: 'editorial note', status: 'verified', sample,
  updated: '2026-01-01T10:00:00.000Z' };
test('palaeography finds a faded repeated word at two scales and across a tile seam, suppresses the key and duplicate hits', () => {
  const hits = findSimilar({ page: ink, samples: [sample, sample], exclude: [sampleBox] });
  assert.equal(hits.length, 2, JSON.stringify(hits));
  assert.deepEqual(hits[0], { box: { x: 772, y: 190, width: 60, height: 24 }, similarity: 100 });
  assert.equal(hits[1].box.x, 320);
  assert.ok(hits[1].similarity >= 80);
  assert.equal(sampleInk(ink, { x: 180, y: 10, width: 90, height: 55 }), undefined);
  assert.throws(() => sampleInk(ink, { ...sampleBox, x: -1 }));
  assert.throws(() => findSimilar({ page: ink, samples: [sample, sample, sample, sample], exclude: [] }));
  assert.throws(() => pageInk({ width: 900, height: 260, rgba: new Uint8ClampedArray(0), contrast: 18 }));
});
test('palaeography keeps hands and decisions separate, preserves provenance, and only projects reviewed literal readings', () => {
  const proposal = { key: verified.id, text: verified.literal, similarity: 82 };
  const rejected: Reading = { ...verified, page: second.sha256, id: 'bad', status: 'rejected', literal: '', proposal,
    box: { x: 320, y: 80, width: 71, height: 29 }, sample: undefined };
  const uncertain: Reading = { ...verified, id: 'maybe', status: 'uncertain', alternative: 'Kglmd', sample: undefined };
  const other = { ...verified, id: 'other', hand: 'B' };
  const corrected = { ...verified, page: second.sha256, id: 'corrected', literal: 'Kglmes', proposal };
  const project = parseProject(JSON.stringify({ ...emptyProject(), pages: [first, second], readings: [verified, rejected, uncertain, other, corrected] }));
  assert.deepEqual(confirmedKeys(project, 'A').map(r => r.id), ['key-1', 'corrected']);
  assert.equal(searchExamples(project, verified).length, 1);
  assert.equal(searchExamples(project, uncertain).length, 0);
  assert.equal(searchExamples({ ...project, readings: [...project.readings, { ...verified, id: 'another' }] }, verified).length, 2);
  assert.deepEqual(exclusions(project, second, verified), [rejected.box, corrected.box]);
  assert.deepEqual(exclusions(project, second, other), [corrected.box]);
  assert.equal(project.readings[4].proposal?.text, 'Kglmed');
  const excerpts = reviewedExcerpts(project);
  assert.deepEqual(excerpts.map(r => r.text), ['Kglmed', 'Kglmed', 'Kglmes']);
  assert.match(excerpts[0].source, /MS 10 · f. 1r · A · xywh=16,25,68,33/);
  assert.doesNotMatch(JSON.stringify(excerpts), /editorial note|Kegyelmed|Kglmd/);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const id = 'org.omi.palaeography';
  const key = getDisciplineWorkspaceStorageKey('user-a', 'default', id);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: { getItem: (s: string) => s === key ? JSON.stringify(project) : null },
  } });
  try {
    assert.equal(readResearchExcerpts(id, 'user-a').length, 3);
    assert.deepEqual(readResearchExcerpts(id, 'user-b'), []);
  } finally { if (old) Object.defineProperty(globalThis, 'window', old); else Reflect.deleteProperty(globalThis, 'window'); }
});
test('project admission rejects detached boxes, duplicate ids, unreviewed keys and foreign fields', () => {
  const project = { ...emptyProject(), pages: [first], readings: [verified] };
  for (const bad of [{ pages: [] }, { pages: [first, first] }, { version: 8 }, { readings: [verified, verified] },
    { readings: [{ ...verified, box: { ...sampleBox, x: 899 } }] }, { readings: [{ ...verified, sample: undefined }] },
    { readings: [{ ...verified, status: 'uncertain' }] }, { sourceBytes: 'omitted' }])
    assert.throws(() => parseProject(JSON.stringify({ ...project, ...bad })));
  assert.deepEqual(mapBox(sampleBox, first, { width: 1800, height: 520 }), { x: 32, y: 50, width: 136, height: 66 });
});
test('portable projects merge idempotently and reject conflicting source metadata or decisions', () => {
  const local = parseProject(JSON.stringify({ ...emptyProject(), pages: [first], readings: [verified] }));
  const incoming = parseProject(JSON.stringify({ ...local, pages: [first, second],
    readings: [verified, { ...verified, id: 'key-2', page: second.sha256 }] }));
  assert.deepEqual(combineProject(local, incoming), incoming);
  assert.deepEqual(combineProject(incoming, local), incoming);
  assert.throws(() => combineProject(local, { ...local, pages: [{ ...first, width: 901 }] }));
  assert.throws(() => combineProject(local, { ...local, readings: [{ ...verified, literal: 'Different' }] }));
  assert.equal(local.readings[0].literal, verified.literal);
});

test('workspace storage refuses stale writes and preserves unreadable data for recovery', () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (s: string) => data.get(s) ?? null, setItem: (s: string, value: string) => data.set(s, value),
  } });
  try {
    const start = loadProject('a');
    const saved = storeProject('a', start.raw, { ...start.project, pages: [first], readings: [verified] });
    assert.deepEqual(loadProject('a'), saved);
    assert.throws(() => storeProject('a', start.raw, emptyProject()));
    assert.deepEqual(loadProject('a'), saved);
    data.set('b', '{bad');
    assert.equal(loadProject('b').failed, true);
    assert.throws(() => storeProject('b', null, emptyProject()));
    assert.equal(data.get('b'), '{bad');
  } finally { if (old) Object.defineProperty(globalThis, 'localStorage', old); else Reflect.deleteProperty(globalThis, 'localStorage'); }
});

test('older reading projects stay unclassified and adopt v2 without losing provenance or accepting invalid labels', () => {
  const legacy = { ...emptyProject(), version: 1, pages: [first], readings: [verified] };
  const migrated = parseProject(JSON.stringify(legacy));
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.readings[0], verified);
  assert.equal(specimenGroups(migrated, 'A', 'unclassified', '', 'hu')[0].examples.length, 1);
  assert.deepEqual(combineProject(migrated, migrated), migrated);
  const classified: Reading = { ...verified, kind: 'abbreviation', variant: 'Raised ending' };
  const current = { ...migrated, readings: [classified] };
  assert.deepEqual(parseProject(JSON.stringify(current)), current);
  assert.deepEqual(reviewedExcerpts(current), reviewedExcerpts(migrated));
  assert.throws(() => parseProject(JSON.stringify({ ...current, version: 1 })));
  for (const bad of [{ kind: 'invalid' }, { variant: '   ' }, { variant: 'x'.repeat(81) }]) {
    assert.throws(() => parseProject(JSON.stringify({ ...current, readings: [{ ...classified, ...bad }] })));
  }
});

test('the specimen index separates hands and kinds, groups variants and filters by expansion and source', () => {
  const a: Reading = { ...verified, kind: 'letter', literal: 's', variant: 'final', expanded: '' };
  const b: Reading = { ...a, id: 'long', page: second.sha256, variant: 'long' };
  const c: Reading = { ...a, id: 'abbr', kind: 'abbreviation', expanded: 'salutem' };
  const project = { ...emptyProject(), pages: [first, second], readings: [a, b, c,
    { ...a, id: 'capital', literal: 'S' }, { ...a, id: 'other', hand: 'B' },
    { ...a, id: 'uncertain', status: 'uncertain' as const, sample: undefined }] };
  const index = specimenGroups(project, 'A', 'all', '', 'hu');
  assert.equal(index.length, 3);
  assert.deepEqual(index.find(g => g.kind === 'letter' && g.literal === 's')?.examples, [a, b]);
  assert.deepEqual(specimenGroups(project, 'A', 'all', 'SALUTEM', 'hu')[0].examples, [c]);
  assert.deepEqual(specimenGroups(project, 'A', 'letter', 'f. 1V', 'hu')[0].examples, [b]);
  assert.deepEqual(specimenGroups(project, 'A', 'letter', 'long', 'hu')[0].examples, [b]);
  assert.deepEqual(specimenGroups(project, 'A', 'letter', 'editorial note', 'hu'), []);
  assert.equal(specimenGroups(project, 'B', 'all', '', 'hu')[0].examples.length, 1);
});

test('letter searches can look inside a verified word and rejected variants stay scoped to the original proposal', () => {
  const letter: Reading = { ...verified, kind: 'letter', literal: 's', variant: 'long' };
  const short = { ...letter, id: 'short', variant: 'short' };
  const other: Reading = { ...letter, id: 'sign', kind: 'sign' };
  const rejected: Reading = { ...letter, id: 'bad', page: second.sha256, literal: '', status: 'rejected', sample: undefined,
    proposal: { key: letter.id, text: letter.literal, kind: 'letter', variant: 'long', similarity: 92 } };
  const word: Reading = { ...verified, id: 'word', page: second.sha256, kind: 'word' };
  const project = { ...emptyProject(), pages: [first, second], readings: [letter, short, other, rejected, word,
    { ...letter, id: 'b', hand: 'B' }, { ...letter, id: 'same' }] };
  assert.equal(searchExamples(project, letter).length, 2);
  assert.equal(searchExamples(project, short).length, 1);
  assert.deepEqual(exclusions(project, second, letter), [rejected.box]);
  assert.deepEqual(exclusions(project, second, short), []);
  assert.deepEqual(exclusions(project, second, other), []);
  assert.deepEqual(exclusions(project, second, word), [word.box]);
});

test('line detection follows mild slant through touching strokes, ignores rules and can isolate a single column', () => {
  const width = 780, height = 260;
  const mask = new Uint8Array(width * height);
  const page = { width, height, mask };
  const full = { x: 0, y: 0, width, height };
  assert.deepEqual(detectRows(page, full), []);
  mask.fill(1, width * 9, width * 10);
  for (let y = 0; y < height; y++) mask[y * width + 2] = 1;
  mask[width * 130 + 301] = 1;
  assert.deepEqual(detectRows(page, full), []);
  for (const baseline of [30, 65, 100, 145]) {
    for (let x = 25; x < 355; x++) {
      if (x % 41 > 33) continue;
      const top = baseline + Math.round(.06 * x);
      for (let y = top; y <= top + 16; y++) if (x % 9 < 3 || y === top + 15) mask[y * width + x] = 1;
    }
  }
  for (let y = 53; y <= 74; y++) mask[y * width + 106] = 1;
  for (let x = 430; x < 690; x += 3) for (let y = 47; y < 72; y++) mask[y * width + x] = 1;
  const left = detectRows(page, { ...full, width: 400 });
  assert.equal(left.length, 4, JSON.stringify(left));
  for (const [i, b] of left.entries()) {
    assert.ok(b.x <= 26 && b.x + b.width >= 351 && b.x + b.width <= 400);
    assert.ok(Math.abs(b.y - [30, 65, 100, 145][i]) <= 4);
    assert.ok(b.height >= 35 && b.height < 50);
  }
  const right = detectRows(page, { x: 401, y: 20, width: 379, height: 85 });
  assert.equal(right.length, 1);
  assert.ok(right[0].x >= 420 && right[0].y <= 47 && right[0].y + right[0].height >= 72);
  assert.throws(() => detectRows(page, { ...full, width: width + 1 }));
  assert.throws(() => detectRows({ ...page, mask: mask.subarray(8) }, full));
});

const line: TranscriptLine = { id: 'L1', box: sampleBox, hand: 'A', verified: true, text: 'Anno Domini' };
test('rediscovery preserves corrected rows, manual order and drafts, including across columns', () => {
  const secondColumn = { ...line, id: 'B', box: { ...sampleBox, x: 400 } };
  const lower = { ...line, id: 'A2', verified: false, box: { ...line.box, y: 172 } };
  const original = [secondColumn, line, lower];
  const boxes = [{ ...line.box, y: 24 }, { ...line.box, y: 99 }];
  const { next, first } = insertRows(original, boxes, 'A', () => 'new');
  assert.equal(first, 'new');
  assert.deepEqual(next.map(r => r.id), ['B', 'L1', 'new', 'A2']);
  assert.equal(next[2].verified, false);
  assert.equal(next[2].text, '');
  assert.deepEqual(insertRows(next, boxes, 'A', () => 'more').next, next);
  assert.deepEqual(original, [secondColumn, line, lower]);
  const indented = [12, 240, 12].map((x, i) => ({ x, y: 20 + i * 40, width: 76, height: 22 }));
  let counter = 0;
  assert.deepEqual(insertRows([], indented, 'A', () => String(++counter)).next.map(row => row.box), indented);
  const [a, b] = splitRow(line, 'split');
  assert.equal(a.text, line.text);
  assert.equal(b.text, '');
  assert.equal(a.box.height + b.box.height, line.box.height);
  assert.equal(mergeRows(a, b)?.verified, false);
  assert.deepEqual(mergeRows(a, b)?.box, sampleBox);
  assert.equal(mergeRows(a, { ...b, hand: 'B' }), undefined);
  assert.equal(mergeRows(a, { ...b, text: 'x'.repeat(4000) }), undefined);
});

test('portable transcripts preserve order and gaps while excluding unreviewed and unrelated text', () => {
  const draft = { ...line, id: 'L2', text: 'private draft', verified: false };
  const last = { ...line, id: 'L3', text: 'ſzolgája' };
  const base = { ...emptyProject(), pages: [first, second], readings: [verified,
    { ...verified, id: 'wrong-hand', hand: 'B' }, { ...verified, id: 'wrong-place', box: { ...sampleBox, x: 507 } },
    { ...verified, id: 'other-leaf', page: second.sha256 }, { ...verified, id: 'unverified', status: 'uncertain' as const, sample: undefined }] };
  const saved = withTranscript(base, first, [line, draft, last]);
  const restored = parseProject(JSON.stringify(saved));
  assert.equal(restored.version, 3);
  assert.deepEqual(restored.pages[0].lines, [line, draft, last]);
  assert.equal(transcriptText(restored), first.source + '\nAnno Domini\n\nſzolgája');
  assert.equal(transcriptText(withTranscript(base, first, [draft])), '');
  assert.deepEqual(lineReadings(restored, first, line), [verified]);
  assert.deepEqual(reviewedExcerpts(restored), reviewedExcerpts(base));
  assert.deepEqual(combineProject(parseProject(JSON.stringify(base)), restored), restored);
  assert.deepEqual(combineProject(restored, parseProject(JSON.stringify(base))), restored);
  assert.deepEqual(combineProject(restored, restored), restored);
  assert.throws(() => combineProject(restored, withTranscript(restored, first, [last, draft, line])));
  for (const patch of [{ hand: '' }, { text: ' ' }, { text: 'a\nb' }, { text: 'x'.repeat(4001) },
    { box: { ...line.box, y: first.height } }, { payload: true }, { verified: 1 }]) {
    assert.throws(() => parseProject(JSON.stringify(withTranscript(base, first, [{ ...line, ...patch } as TranscriptLine]))));
  }
  assert.throws(() => parseProject(JSON.stringify({ ...saved, version: 2 })));
  assert.throws(() => parseProject(JSON.stringify(withTranscript(base, first, [line, line]))));
  assert.throws(() => parseProject(JSON.stringify(withTranscript(base, first,
    Array.from({ length: 251 }, (_, i) => ({ ...line, id: String(i) }))))));
});

test('manuscript insertion offers only verified lines with stable location and no private draft', () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const id = 'org.omi.palaeography';
  const key = getDisciplineWorkspaceStorageKey('test', 'default', id);
  const local = withTranscript({ ...emptyProject(), pages: [first, second] }, first, [
    { ...line, id: 'skipped', verified: false, text: 'private' }, line,
  ]);
  const project = withTranscript(local, second, [line]);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: { getItem: (s: string) => s === key ? JSON.stringify(project) : null },
  } });
  try {
    const excerpts = readResearchExcerpts(id, 'test');
    assert.equal(excerpts.length, 2);
    assert.notEqual(excerpts[0].id, excerpts[1].id);
    assert.equal(excerpts[0].source, 'MS 10 · f. 1r · 2 · A · xywh=16,25,68,33');
    assert.equal(excerpts[0].text, line.text);
    assert.doesNotMatch(JSON.stringify(excerpts), /private/);
    assert.deepEqual(readResearchExcerpts(id, 'someone-else'), []);
  } finally { if (prior) Object.defineProperty(globalThis, 'window', prior); else Reflect.deleteProperty(globalThis, 'window'); }
});

test('detached strokes between lines do not create extra rows at different slopes and spacings', () => {
  const width = 960, height = 820;
  for (let angle = -4; angle <= 4; angle++) for (const spacing of [30, 45, 65]) {
    const mask = new Uint8Array(width * height);
    let seed = 123459;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 11; i++) {
      for (let x = 45 + (i % 3) * 36; x < 890 - (i % 4) * 27; x++) {
        if (x % 71 >= 52) continue;
        const base = 64 + i * spacing + Math.floor((x - width / 2) * Math.tan(angle * Math.PI / 180) + Math.sin(x * .027 + i) * 1.5);
        for (let y = base - (x % 31 < 3 ? 22 : 14); y <= base + (x % 41 <= 3 ? 9 : 0); y++) {
          if (((x + y) % 11 <= 3 || y === base - 2) && random() > .09) mask[y * width + x] = 1;
        }
      }
    }
    for (let i = 0; i < 700; i++) mask[Math.floor(random() * mask.length)] = 1;
    const boxes = detectRows({ width, height, mask }, { x: 0, y: 0, width, height });
    assert.equal(boxes.length, 11, JSON.stringify({ angle, spacing, boxes }));
    assert.ok(boxes.every((b, i) => Math.abs(b.y + b.height / 2 - (64 + i * spacing - 6)) < 16));
  }
});

test('PDF pages retain document identity and physical position across grouping, export and transcript updates', () => {
  const ref = { sha256: 'c'.repeat(64), number: 42, count: 700 };
  const page = { ...first, name: 'register.pdf', pdf: ref, sha256: pdfPageId(ref) };
  const otherRef = { ...ref, number: 43 };
  const next = { ...page, pdf: otherRef, sha256: pdfPageId(otherRef) };
  const reading = { ...verified, page: page.sha256 };
  const project = parseProject(JSON.stringify({ ...emptyProject(), version: 4, pages: [page, next], readings: [reading] }));
  assert.notEqual(page.sha256, next.sha256);
  assert.notEqual(page.sha256, pdfPageId({ ...ref, sha256: 'd'.repeat(64) }));
  assert.equal(sourceLabel(page), first.source + ' · PDF 42/700');
  assert.equal(sourceLabel(first), first.source);
  assert.deepEqual(specimenGroups(project, 'A', 'all', 'PDF 42/700', 'hu')[0].examples, [reading]);
  assert.match(reviewedExcerpts(project)[0].source, /PDF 42\/700 · A · xywh=/);
  const updated = withTranscript(project, page, [line]);
  assert.equal(updated.version, 4);
  assert.equal(transcriptText(updated), sourceLabel(page) + '\n' + line.text);
  assert.deepEqual(combineProject(emptyProject(), updated), updated);
  assert.deepEqual(combineProject(updated, updated), updated);
  assert.throws(() => parseProject(JSON.stringify({ ...project, version: 3 })));
  assert.throws(() => parseProject(JSON.stringify({ ...project, pages: [page, { ...next, pdf: { ...otherRef, count: 701 } }] })));
  for (const bad of [{ number: 0 }, { number: 41 }, { number: 1.2 }, { count: 41 }, { count: 100001 },
    { sha256: first.sha256 }, { bytes: 'file data' }, { url: 'https://example.invalid' }]) {
    assert.throws(() => parseProject(JSON.stringify({ ...project, pages: [{ ...page, pdf: { ...ref, ...bad } }] })));
  }
});

test('PDF selection accepts extension or media type and bounds rotated and large page canvases', () => {
  assert.ok(pdfCandidate({ name: 'folio.PDF', type: '' }));
  assert.ok(pdfCandidate({ name: 'folio', type: 'application/pdf' }));
  assert.ok(!pdfCandidate({ name: 'folio.pdf.png', type: 'image/png' }));
  for (const [w, h] of [[595, 842], [842, 595], [25000, 38000], [14000, 810], [180, 90]]) {
    for (const preview of [true, false]) {
      const scale = pdfScale(w, h, preview);
      assert.equal(scale, pdfScale(h, w, preview));
      assert.ok(Math.max(w, h) * scale <= (preview ? 1000 : 4096) + .001);
      assert.ok(w * h * scale * scale <= (preview ? 900000 : 8000000) + .001);
    }
  }
  for (const invalid of [0, -13, Infinity, NaN, 1e100]) assert.throws(() => pdfScale(invalid, 720));
});

const volume = { sha256: '3'.repeat(64), count: 100_000 };
const keyProject = { ...emptyProject(), pages: [first], readings: [verified] };
const candidate: PdfMatch = { ref: { ...volume, number: 42 }, size: { width: 900, height: 260 },
  box: sampleBox, similarity: 92, preview: 'local' };

test('PDF searches require a verified key and a bounded one-based page interval', () => {
  assert.ok(validRange(1, 25, 100_000));
  assert.ok(validRange(100_000, 100_000, 100_000));
  for (const [from, to, count] of [[0, 1, 2], [2, 1, 2], [1, 26, 26], [1, 3, 2], [1.5, 2, 2], [1, 2, 100_001]]) {
    assert.equal(validRange(from, to, count), false);
  }
  assert.throws(() => startReport(volume, keyProject, verified, 18, 30, 55));
  assert.throws(() => startReport(volume, emptyProject(), verified, 18, 1, 2));
  const uncertain = { ...verified, status: 'uncertain' as const, sample: undefined };
  assert.throws(() => startReport(volume, { ...keyProject, readings: [uncertain] }, uncertain, 18, 1, 1));
  const report = startReport(volume, keyProject, verified, 18, 42, 44);
  assert.ok(sameSearch(report, volume, verified));
  assert.equal(sameSearch(report, { ...volume, sha256: first.sha256 }, verified), false);
  assert.equal(sameSearch(report, volume, { ...verified, updated: '2026-01-02T00:00:00.000Z' }), false);
  assert.equal(sameSearch(report, volume, uncertain), false);
});

test('PDF range cancellation discards in-flight results and resume skips completed pages, reporting errors separately', async () => {
  const request = startReport(volume, keyProject, verified, 19, 42, 45);
  const controller = new AbortController();
  const visited: number[] = [];
  let latest = request;
  await assert.rejects(scanRange(request, controller.signal, async ref => {
    visited.push(ref.number);
    if (ref.number === 43) controller.abort();
    return [{ ...candidate, ref }];
  }, progress => { latest = progress; }), { name: 'AbortError' });
  assert.equal(latest.completed, 1);
  assert.deepEqual(latest.matches, [candidate]);
  assert.deepEqual(latest.failed, []);
  const resumed = await scanRange(latest, new AbortController().signal, async ref => {
    visited.push(ref.number);
    if (ref.number === 43) throw new Error('Bad leaf');
    return ref.number === 44 ? [] : [{ ...candidate, ref }];
  }, progress => { latest = progress; });
  assert.deepEqual(visited, [42, 43, 43, 44, 45]);
  assert.deepEqual(resumed.failed, [43]);
  assert.equal(resumed.completed, 4);
  assert.deepEqual(resumed.matches.map(m => m.ref.number), [42, 45]);
  assert.deepEqual(resumed.samples, [sample]);
  assert.equal(request.matches.length, 0);
  assert.equal(request.completed, 0);
});

test('PDF candidates stay bound to the exact volume, leaf, dimensions, and verified key and respect review decisions', () => {
  const { ref, size } = candidate;
  const leaf = { ...second, sha256: pdfPageId(ref), pdf: ref };
  const reviewed = { ...verified, id: 'later', page: leaf.sha256, box: { ...sampleBox, x: sampleBox.x + 1 } };
  const project = { ...keyProject, version: 4 as const, pages: [first, leaf], readings: [verified, reviewed] };
  const review = { match: candidate, key: verified, contrast: 18 };
  assert.equal(knownLeaf(project, ref, size), leaf);
  assert.throws(() => knownLeaf(project, ref, { ...size, height: 300 }));
  assert.ok(reviewFits(review, size, ref, project));
  assert.equal(reviewFits(review, size, { ...ref, number: 43 }, project), false);
  assert.equal(reviewFits(review, size, { ...ref, sha256: second.sha256 }, project), false);
  assert.equal(reviewFits(review, { ...size, width: 899 }, ref, project), false);
  assert.equal(reviewFits(review, size, ref, emptyProject()), false);
  const other = { ...candidate, ref: { ...ref, number: 43 } };
  const report = { ...startReport(volume, keyProject, verified, 18, 42, 43), matches: [candidate, other] };
  assert.deepEqual(remainingMatches(report, project), [other]);
  const rejected = { ...reviewed, status: 'rejected' as const, sample: undefined, literal: '',
    proposal: { key: verified.id, text: verified.literal, similarity: 92 } };
  assert.deepEqual(remainingMatches(report, { ...project, readings: [verified, rejected] }), [other]);
  assert.deepEqual(remainingMatches(report, { ...project, readings: [verified, { ...rejected, hand: 'B' }] }), report.matches);
});

test('line keys are verified, unique by diplomatic form within one hand and prefer the chosen example', () => {
  const other = { ...verified, id: 'later', expanded: 'Kegyelmednek' };
  const form = { ...verified, id: 'long', variant: 'long' };
  const letter = { ...verified, id: 'letter', kind: 'letter' as const };
  const project = { ...keyProject, readings: [verified, other, form, letter,
    { ...verified, id: 'second', literal: 'Kegyelmed', hand: 'B' },
    { ...verified, id: 'uncertain', literal: 'Kglmd', status: 'uncertain' as const, sample: undefined }] };
  assert.deepEqual(lineKeys(project, ' A ', verified.id), [verified, letter, form]);
  assert.deepEqual(lineKeys(project, 'A'), [letter, form, other]);
  assert.deepEqual(lineKeys(project, 'C'), []);
  assert.equal(lineRegion(ink, first, line).query(project, verified).samples.length, 2);
});

test('cropped line queries map exclusions and repeated marks back into the original scan', async () => {
  const last = { x: 772, y: 190, width: 60, height: 24 };
  const target = { ...line, box: { x: 755, y: 180, width: 100, height: 52 } };
  const rejection: Reading = { ...verified, id: 'no', status: 'rejected', literal: '', sample: undefined, box: last,
    proposal: { key: verified.id, text: verified.literal, similarity: 100 } };
  const project = { ...keyProject, readings: [verified, rejection] };
  const region = lineRegion(ink, first, target);
  const hits = findSimilar(region.query(keyProject, verified));
  assert.deepEqual(region.onPage(hits), [{ box: last, similarity: 100 }]);
  assert.deepEqual(findSimilar(region.query(project, verified)), []);
  assert.equal(region.query(project, { ...verified, variant: 'short' }).exclude.length, 0);
  const small = lineRegion(ink, { ...first, width: 1800, height: 520 },
    { ...line, box: { x: 31, y: 49, width: 136, height: 66 } });
  const result = small.onPage([{ box: { x: 0, y: 0, width: 68, height: 33 }, similarity: 98 }]);
  assert.deepEqual(result[0].box, { x: 32, y: 50, width: 135, height: 65 });
});

test('a verified occurrence ranks before visual alternatives and the query loop reuses its crop', async () => {
  const alternative = { ...verified, id: 'alt', page: second.sha256, literal: 'Kglmd' };
  const project = { ...keyProject, pages: [first, second], readings: [verified, alternative] };
  const progress: number[] = [];
  let mask: Uint8Array | undefined;
  const before = structuredClone(project);
  const result = await matchLine(project, first, line, ink, [alternative, verified], new AbortController().signal,
    async input => {
      if (mask) assert.equal(input.page.mask, mask);
      mask = input.page.mask;
      return [{ box: { x: 1, y: 1, width: 65, height: 31 }, similarity: 100 }];
    }, done => progress.push(done));
  assert.deepEqual(progress, [1, 2]);
  assert.deepEqual(result, [{ box: sampleBox, alternatives: [{ box: sampleBox, key: verified },
    { box: { ...sampleBox, x: 17, y: 26, width: 65, height: 31 }, key: alternative, similarity: 100 }] }]);
  assert.deepEqual(project, before);
});

test('line searches reject unsuitable keys and stop without a partial result on cancellation', async () => {
  const keys = Array.from({ length: MAX_LINE_KEYS + 1 }, (_, i) => ({ ...verified, id: 'k' + i, literal: String(i) }));
  const project = { ...keyProject, readings: keys };
  const controller = new AbortController();
  let calls = 0;
  const run = (selected: Reading[], hand = 'A') =>
    matchLine(project, first, { ...line, hand }, ink, selected, controller.signal,
      async () => { calls++; controller.abort(); return []; }, () => assert.fail('Unexpected progress'));
  await assert.rejects(run([]), RangeError);
  await assert.rejects(run(keys), RangeError);
  await assert.rejects(run([keys[0], keys[0]]), RangeError);
  await assert.rejects(run([keys[0]], 'B'), RangeError);
  await assert.rejects(run([verified]), RangeError);
  assert.equal(calls, 0);
  await assert.rejects(run(keys.slice(0, MAX_LINE_KEYS)), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('draft choices preserve reading order, reject nested duplication and omit unreviewed shapes', () => {
  const word = { key: verified, box: sampleBox };
  const letter = { key: { ...verified, literal: 'K' }, box: { ...sampleBox, width: 15 } };
  const after = { key: { ...verified, literal: 'ſzolgája\r\nvala' }, box: { ...sampleBox, x: 205 } };
  const positions = linePositions([after, word, letter]);
  assert.equal(positions.length, 3);
  const { choices } = startDraft(positions, false);
  assert.equal(composeLine(choices), '');
  choices[2].status = 'include';
  assert.equal(composeLine(choices), 'ſzolgája vala');
  choices[0].status = 'include';
  assert.equal(conflict(choices, 1), 0);
  assert.equal(composeLine(choices), 'Kglmed ſzolgája vala');
  choices[2].before = 'gap';
  assert.equal(composeLine(choices), 'Kglmed […] ſzolgája vala');
  choices[0].status = 'skip';
  assert.equal(conflict(choices, 1), -1);
  choices[1].status = 'include';
  choices[2].before = 'join';
  assert.equal(composeLine(choices), 'Kſzolgája vala');
  const rtl = startDraft(positions, true);
  assert.equal(rtl.choices[0].candidate, after);
  assert.deepEqual(propose(word), { candidate: word, before: 'space', text: 'Kglmed', status: 'pending' });
});

test('quarter turns preserve every source pixel, including right and bottom edges', () => {
  const size = { width: 7, height: 5 };
  assert.deepEqual(toView({ x: 0, y: 1, width: 3, height: 4 }, size, 90), { x: 0, y: 0, width: 4, height: 3 });
  assert.deepEqual(toView({ x: 0, y: 1, width: 3, height: 4 }, size, 270), { x: 1, y: 4, width: 4, height: 3 });
  for (const angle of [0, 90, 180, 270] as const) {
    const view = orientedSize(size, angle);
    assert.equal(turn(turn(angle, -1), 1), angle);
    for (let x = 0; x < size.width; x++) for (let y = 0; y < size.height; y++) {
      for (let w = 1; w <= size.width - x; w++) for (let h = 1; h <= size.height - y; h++) {
        const box = { x, y, width: w, height: h };
        const turned = toView(box, size, angle);
        assert.ok(turned.x >= 0 && turned.y >= 0 && turned.x + turned.width <= view.width &&
          turned.y + turned.height <= view.height);
        assert.deepEqual(toSource(turned, size, angle), box);
        assert.deepEqual(toView(turned, view, 90), toView(box, size, turn(angle, 1)));
      }
    }
  }
});

test('rotation is saved per leaf without changing transcript anchors, keys or other leaves', () => {
  const project = withTranscript({ ...keyProject, pages: [first, second] }, first, [line]);
  const rotated = withRotation(project, first, 270);
  const reopened = parseProject(JSON.stringify(rotated));
  assert.equal(reopened.version, 5);
  assert.deepEqual(reopened.pages[1], second);
  assert.deepEqual(reopened.pages[0], { ...first, lines: [line], rotation: 270 });
  assert.deepEqual(reopened.readings, project.readings);
  assert.equal(withTranscript(reopened, second, [line]).version, 5);
  assert.equal(transcriptText(reopened), transcriptText(project));
  const rows = [{ ...line, box: toView(line.box, first, 270) }];
  const working = lineView(reopened, reopened.pages[0], 270, rows);
  assert.equal(lineReadings(working, working.pages[0], rows[0])[0].literal, verified.literal);
  assert.deepEqual(working.readings[0].box, rows[0].box);
  assert.deepEqual(line.box, sampleBox);
  assert.throws(() => combineProject(project, reopened), /Different source metadata/);
  assert.throws(() => parseProject(JSON.stringify({ ...rotated, version: 4 })));
  for (const rotation of [0, -90, 45, 360, '90', null]) {
    assert.throws(() => parseProject(JSON.stringify({ ...rotated, pages: [{ ...first, rotation }] })));
  }
  const reset = withRotation(reopened, reopened.pages[0], 0);
  assert.deepEqual(parseProject(JSON.stringify(reset)).pages, project.pages);
});

test('word and group detection separate large and small gaps and preserve original pixel offsets', () => {
  const width = 240, height = 50;
  const mask = new Uint8Array(width * height);
  for (const x of [12, 38, 112, 138]) for (let y = 5; y < 45; y++)
    mask.fill(1, y * width + x, y * width + x + 20);
  mask.fill(1, 25 * width, 26 * width);
  const a = partGaps({ width, height, mask }, 480);
  assert.deepEqual(a.cuts(a.minimum('word')), [170]);
  assert.deepEqual(a.cuts(a.minimum('group')), [70, 170, 270]);
  assert.deepEqual(a.cuts(60), []);
  const blank = partGaps({ width, height, mask: new Uint8Array(width * height) }, 480);
  assert.deepEqual(blank.cuts(1), []);
  const noisy = partGaps({ width: 1600, height: 1, mask: Uint8Array.from({ length: 1600 }, (_, i) => i % 2) }, 1600);
  assert.equal(noisy.cuts(1).length, 127);
  assert.throws(() => partSpans(100, [12, 12]));
  assert.throws(() => partSpans(100, [100]));
});

test('segment descriptors ignore adjacent curved strips and blank parts, with tight source anchors', () => {
  const width = 200, height = 80;
  const box = { width, height, x: 0, y: 0 }, page = { ...first, width, height };
  const strip = stripPlan(box, { slant: -5, bend: 24 }, 0);
  const frame = { ...line, box, strip };
  const mask = new Uint8Array(width * height);
  for (let y = 28; y < 42; y++) mask.fill(1, y * width + 60, y * width + 82);
  const original = partAnalysis({ width, height, mask }, page, frame);
  const [left, right] = partSpans(width, [100]);
  const clean = original.at(left)!;
  assert.deepEqual(clean.box, { x: 60, y: 28, width: 22, height: 14 });
  for (let y = 1; y < 9; y++) mask.fill(1, y * width + 54, y * width + 132);
  const noisy = partAnalysis({ width, height, mask }, page, frame);
  assert.deepEqual(noisy.at(left), clean);
  assert.equal(noisy.at(right), undefined);
  assert.equal(noisy.at({ left: 60, right: 61 }), undefined);
});

test('part suggestions isolate the hand, class and reviewed forms and exclude the current position', () => {
  const key = { ...verified, kind: 'group' as const, literal: 'ſt', variant: 'Long' };
  const readings: Reading[] = [key, { ...key, id: 'b', hand: 'B' }, { ...key, id: 'c', kind: 'word' },
    { ...key, id: 'd', status: 'uncertain', sample: undefined }, { ...key, id: 'e', page: second.sha256 },
    { ...key, id: 'f', page: second.sha256, variant: 'Short' }, { ...key, id: 'g', page: second.sha256 }];
  const current = { box: sampleBox, sample };
  const matches = visualEvidence(readings, first.sha256, ' A ', 'group', current);
  assert.deepEqual(matches.map(m => [m.key.id, m.similarity]), [['e', 100], ['f', 100]]);
  assert.deepEqual(visualEvidence(readings, first.sha256, 'C', 'group', current), []);
  assert.deepEqual(visualEvidence([key], first.sha256, 'A', 'group', current), []);
  const shifted = { ...current, box: { ...sampleBox, x: sampleBox.x + 2 } };
  assert.deepEqual(visualEvidence([key], first.sha256, 'A', 'group', shifted), []);
});

const word: Reading = { ...verified, literal: 'Domini', kind: 'word' };
const alternative: Reading = { ...word, id: 'alternative', box: { ...sampleBox, x: 130 }, literal: 'Domino' };
const part: Fragment = { sample: { sample, box: sampleBox }, kind: 'word' };
const anno: Fragment = { kind: 'word', verified: { ...word, literal: 'Anno', id: 'anno',
  page: second.sha256, box: { ...sampleBox, x: 230 } } };

test('adaptive voting rewards independent examples, limits their impact and abstains on competing readings', () => {
  const visual = (keys: Reading[]) => predict(visualEvidence(keys, second.sha256, 'A', 'word', part.sample!));
  const duplicate = { ...word, id: 'duplicate', box: { ...sampleBox, x: 15 } };
  const once = visual([alternative, word, duplicate]);
  assert.equal(once.suggestion, undefined);
  assert.deepEqual(once.choices.map(e => e.examples), [1, 1]);
  const examples = [260, 360, 460, 560].map(x => ({ ...word, id: 'example-' + x, box: { ...sampleBox, x } }));
  const result = visual([alternative, word, ...examples]);
  assert.equal(result.suggestion?.key.literal, 'Domini');
  assert.equal(result.suggestion?.examples, 3);
  assert.equal(result.suggestion?.similarity, 100);
  const variants = examples.map((r, i) => ({ ...r, variant: 'form ' + i }));
  const tied = visual([...variants, alternative]);
  assert.equal(tied.suggestion, undefined);
  assert.ok(tied.choices.some(item => item.key.literal === 'Domino'));
  assert.equal(visual(variants).suggestion?.key.literal, 'Domini');
  const base = once.choices[1];
  assert.equal(predict([{ ...base, similarity: 85, rank: 89 }]).suggestion, undefined);
  assert.equal(predict([{ ...base, similarity: 86, rank: 85 }]).suggestion, undefined);
  const boundary = { ...base, similarity: 86, rank: 86 };
  assert.equal(predict([boundary, { ...once.choices[0], rank: 83 }]).suggestion, undefined);
  assert.equal(predict([boundary, { ...once.choices[0], rank: 82 }]).suggestion, boundary);
  assert.equal(visual([{ ...word, literal: '[…]' }]).choices.length, 0);
});

test('verified corrections are local to the same visual form and hand and never rewrite the source score', () => {
  const corrected = { ...alternative, proposal: { key: word.id, text: word.literal, kind: word.kind, similarity: 100 } };
  const read = (keys: Reading[]) => readPart([part], 0, keys, second.sha256, 'A', new Map(), false);
  const result = read([word, corrected]);
  assert.equal(result.suggestion?.key.literal, 'Domino');
  assert.equal(result.choices[1].corrections, 1);
  assert.equal(result.choices[1].similarity, 100);
  for (const other of [{ ...corrected, hand: 'B' }, { ...corrected, kind: 'group' as const },
    { ...corrected, status: 'uncertain' as const, sample: undefined }, { ...corrected, sample: { ...sample, width: 3 } }])
    assert.equal(read([word, other]).choices[0].corrections, 0);
  const rejected: Reading = { ...corrected, status: 'rejected', literal: '', sample: undefined,
    page: second.sha256, box: sampleBox };
  assert.equal(read([word, rejected]).choices.length, 0);
  assert.equal(read([word, { ...rejected, hand: 'B' }]).suggestion?.key.literal, 'Domini');
  assert.equal(read([word, { ...rejected, box: alternative.box }]).suggestion?.key.literal, 'Domini');
});

test('only other verified lines of this hand contribute word pairs and never invent an unseen shape', () => {
  const pages = [{ ...first, lines: [{ ...line, text: 'Anno Domini Anno Domini' },
    { ...line, id: 'L2', text: 'Anno Domino', verified: false }, { ...line, id: 'L3', text: 'Anno Domino', hand: 'B' },
    { ...line, id: 'L4', text: 'Anno […] Domino' }] }, { ...second, lines: [{ ...line, text: 'Anno Domino' }] }];
  const pairs = wordPairs(pages, second.sha256, line.id, ' A ');
  assert.deepEqual([...pairs], [['Anno Domini', 1], ['Domini Anno', 1]]);
  const read = (parts: Fragment[], rtl = false) => readPart(parts, rtl ? 0 : 1,
    [alternative, word], second.sha256, 'A', pairs, rtl);
  assert.equal(read([anno, part]).suggestion?.key.literal, 'Domini');
  assert.equal(read([part, anno], true).suggestion?.pairs, 1);
  assert.equal(read([part, part]).suggestion, undefined);
  assert.equal(read([{ ...anno, verified: { ...anno.verified!, hand: 'B' } }, part]).suggestion, undefined);
  assert.equal(read([anno, { kind: 'word' }]).suggestion, undefined);
  assert.equal(read([anno, { ...part, sample: { box: sampleBox, sample: { ...sample, width: 3 } } }]).suggestion, undefined);
  assert.equal(wordPairs([{ ...first, lines: [{ ...line, verified: false }] }], second.sha256, line.id, 'A').size, 0);
});

test('preview is reversible, respects reading direction and gaps, and never trains on its own guesses', async () => {
  const controller = new AbortController();
  const inputs: Fragment[] = [part, part, { ...part, treatment: 'gap' }, anno];
  const keys = [word];
  const draft = (parts: Fragment[], rtl = true) => previewDraft(parts, keys, second.sha256, 'A',
    new Map([['Domini Domini', 1]]), rtl, 'word', controller.signal);
  const before = JSON.stringify([inputs, keys]);
  const preview = await draft(inputs);
  assert.equal(preview.text, 'Anno […] Domini Domini');
  assert.equal(preview.proposed, 2);
  assert.deepEqual(preview.parts.map(p => p.index), [3, 2, 1, 0]);
  assert.equal(preview.parts[3].suggestion?.pairs, 0);
  assert.equal((await draft(inputs, false)).text, 'Domini Domini […] Anno');
  assert.equal(JSON.stringify([inputs, keys]), before);
  const ignored = await draft([part, { ...part, treatment: 'ignore' }, anno]);
  assert.equal(ignored.text, 'Anno Domini');
  assert.equal(ignored.proposed, 1);
  assert.equal(ignored.parts[1].ignored, true);
  assert.equal((await draft([{ ...anno, treatment: 'ignore' }])).text, 'Anno');
  const groups = await previewDraft([{ ...part, kind: 'group' }, { kind: 'group' }], [{ ...word, kind: 'group', literal: 'ſt' }],
    second.sha256, 'A', new Map(), false, 'group', controller.signal);
  assert.equal(groups.text, 'ſt[…]');
  controller.abort();
  await assert.rejects(draft(inputs), { name: 'AbortError' });
});

test('portable partitions keep version and orientation through rotation and reject stale or invalid geometry', () => {
  const parts = { mode: 'group' as const, rotation: 270 as const, cuts: [11, 22] };
  const row = { ...line, parts };
  const saved = withTranscript({ ...emptyProject(), pages: [first] }, first, [row]);
  assert.equal(saved.version, 7);
  const next = parseProject(JSON.stringify(withRotation(saved, first, 90)));
  assert.equal(next.version, 7);
  assert.equal(sameTranscript([row], next.pages[0].lines!), true);
  assert.equal(sameTranscript([line], [row]), false);
  assert.equal(sameTranscript([row], [{ ...row, parts: { ...parts, cuts: [10, 22] } }]), false);
  assert.equal(withTranscript(next, first, [line]).version, 7);
  const halves = splitRow(row, 'L2');
  assert.ok(halves.every(h => !h.parts));
  assert.equal(mergeRows(row, { ...row, id: 'L2' })?.parts, undefined);
  for (const cuts of [[1, 1], [1, 0], [1, 2.5], [2, 1], [-1], [33], [999]]) {
    assert.throws(() => parseProject(JSON.stringify(withTranscript(saved, first, [{ ...row, parts: { ...parts, cuts } }]))));
  }
  assert.throws(() => parseProject(JSON.stringify({ ...saved, version: 6 })));
  const group = { ...verified, kind: 'group' as const };
  assert.throws(() => parseProject(JSON.stringify({ ...emptyProject(), version: 6, pages: [first], readings: [group] })));
  const project = parseProject(JSON.stringify({ ...saved, readings: [group] }));
  assert.equal(specimenGroups(project, 'A', 'group', '', 'hu')[0].examples.length, 1);
});

test('guided lines use low-ink seams inside the selection even with connected ascenders', () => {
  const width = 90, height = 88;
  const mask = new Uint8Array(width * height).fill(1);
  // Densely written bands are connected by four dark columns, no blank rows.
  for (const y of [26, 27, 44, 45, 69, 70]) {
    mask.fill(0, y * width + 15, y * width + 71);
  }
  const area = { x: 30, y: 8, width: 120, height: 160 };
  const profile = inkRows({ mask, width, height }, { width: 180, height: 176 }, area);
  assert.equal(profile.length, 80);
  assert.equal(profile[0], 60);
  assert.equal(profile[22], 4);
  assert.deepEqual(suggestCuts(area.height, 4), [40, 80, 120]);
  assert.deepEqual(suggestCuts(area.height, 4, profile), [46, 82, 132]);
  assert.deepEqual(suggestCuts(101, 4, new Uint16Array(80).fill(3)), [25, 51, 76]);
  assert.deepEqual(suggestCuts(101, 4, new Uint16Array(3)), [25, 51, 76]);
  assert.throws(() => inkRows(ink, first, { ...sampleBox, x: -1 }));
});

test('manual cuts cannot cross or leave holes, and round-trip through every page rotation', () => {
  const cuts = suggestCuts(100, 4);
  assert.deepEqual(moveCut(100, cuts, 1, -8), [25, 26, 75]);
  assert.deepEqual(moveCut(100, cuts, 1, 200), [25, 74, 75]);
  assert.deepEqual(moveCut(100, cuts, 2, 100), [25, 50, 99]);
  assert.equal(moveCut(100, cuts, 0, NaN), cuts);
  assert.deepEqual(cuts, [25, 50, 75]);
  for (const bad of [0, 1, 1.5, 101, Infinity]) assert.throws(() => suggestCuts(100, bad));
  assert.throws(() => suggestCuts(900, 251));
  for (const bad of [[], [0], [1, 1], [1, 4, 3], [1.5], [2, NaN], [33]]) assert.throws(() => lineBands(sampleBox, bad));
  for (const angle of [0, 90, 180, 270] as const) {
    const area = toView(sampleBox, first, angle);
    const profile = Uint16Array.from({ length: 60 }, (_, i) => (i * 3) % 7);
    for (let count = 2; count <= area.height; count++) {
      const bands = lineBands(area, suggestCuts(area.height, count, profile));
      assert.equal(bands.length, count);
      let top = area.y;
      for (const band of bands) {
        assert.equal(band.y, top);
        assert.ok(band.height > 0);
        assert.deepEqual(toView(toSource(band, first, angle), first, angle), band);
        top += band.height;
      }
      assert.equal(top, area.y + area.height);
    }
  }
});

test('guided selections preserve existing rows and refuse partial insertion at capacity', () => {
  const area = { ...line.box, y: 5, height: 80 };
  const cuts = [20, 53];
  const sibling = { ...line, id: 'outside', box: { ...line.box, x: 180 } };
  const original = [line, sibling];
  let ids = 0;
  const makeId = () => 'new-' + (++ids);
  assert.deepEqual(planRows(original, area, cuts, false).map(b => b.skip), [false, true, false]);
  assert.equal(applyRows(original, area, cuts, undefined, 'C', 1, makeId), undefined);
  assert.equal(applyRows(original, line.box, [12], undefined, 'C', 5, makeId), undefined);
  assert.equal(ids, 0);
  const added = applyRows(original, area, cuts, undefined, 'C', 2, makeId)!;
  assert.equal(added.first, 'new-1');
  assert.deepEqual(added.next.map(x => x.id), ['new-1', 'L1', 'new-2', 'outside']);
  assert.equal(added.next[1], line);
  assert.equal(added.next[0].hand, 'C');
  assert.equal(original.length, 2);
});

test('dividing a verified frame keeps its hand, position, id and complete text in a draft', () => {
  const left = { ...line, id: 'before' }, right = { ...line, id: 'after' };
  const original = [left, line, right];
  let id = 0;
  const divide = (box: typeof sampleBox, room: number) =>
    applyRows(original, box, [10, 23], line.id, 'B', room, () => 'split-' + (++id));
  assert.equal(divide(line.box, 1), undefined);
  assert.equal(divide({ ...line.box, x: 4 }, 2), undefined);
  const { first: focus, next } = divide(line.box, 2)!;
  assert.equal(focus, line.id);
  assert.deepEqual(next.map(r => r.id), ['before', 'L1', 'split-1', 'split-2', 'after']);
  assert.deepEqual(next.slice(1, 4).map(r => r.text), [line.text, '', '']);
  assert.ok(next.slice(1, 4).every(r => !r.verified && r.hand === line.hand));
  assert.equal(next[0], left);
  assert.equal(next[4], right);
  assert.equal(line.verified, true);
});

test('saved line state ignores property order but detects text, location, verification and order changes', () => {
  const { x, y, width, height } = line.box;
  const alternate = { text: line.text, hand: line.hand, box: { y, height, x, width }, verified: true, id: line.id };
  assert.equal(sameTranscript([line], [alternate]), true);
  for (const patch of [{ hand: 'B' }, { id: 'L2' }, { text: 'anno' }, { verified: false },
    { box: { ...line.box, width: width - 1 } }]) {
    assert.equal(sameTranscript([line], [{ ...alternate, ...patch }]), false);
  }
  const two = { ...line, id: 'L2' };
  assert.equal(sameTranscript([line, two], [two, line]), false);
  assert.equal(sameTranscript([line, two], [line]), false);
});


test('a curved column is flattened without changing the source mask, and line strips survive saved source coordinates', () => {
  const size = { width: 640, height: 360 };
  const area = { x: 0, y: 0, ...size };
  const plan = stripPlan(area, { slant: 10, bend: 18 }, 0);
  const mask = new Uint8Array(size.width * size.height);
  for (const baseline of [22, 68, 114, 160, 206]) {
    for (let x = 15; x < size.width - 15; x++) {
      if (x % 41 > 33) continue;
      const top = baseline + Math.round(stripTop(plan.tops, (x + .5) / size.width));
      for (let y = top; y < top + 13; y++) if (x % 7 < 3 || y === top + 11) mask[y * size.width + x] = 1;
    }
  }
  const original = mask.slice(), ink = { ...size, mask };
  const estimate = estimateStraightening(ink, size, area);
  assert.ok(Math.abs(estimate.slant - 10) <= 3, JSON.stringify(estimate));
  assert.ok(Math.abs(estimate.bend - 18) <= 3, JSON.stringify(estimate));
  const flat = flattenedInk(ink, size, area, stripPlan(area, estimate, 0));
  const boxes = detectRows(flat, { x: 0, y: 0, width: flat.width, height: flat.height });
  assert.equal(boxes.length, 5, JSON.stringify(boxes));
  assert.deepEqual(mask, original);
  const page = { ...first, ...size };
  const cuts = [51, 97, 143, 189];
  const before = { ...line, box: area };
  let id = 0;
  const applied = applyRows([before], area, cuts, before.id, 'B', 4, () => 'curve-' + (++id), plan)!;
  assert.equal(applied.next.length, 5);
  assert.equal(applied.next[0].text, before.text);
  assert.ok(applied.next.every(row => !row.verified && row.strip && row.id));
  const project = withTranscript({ ...emptyProject(), pages: [page] }, page, applied.next);
  assert.equal(project.version, 6);
  assert.deepEqual(parseProject(JSON.stringify(project)).pages[0].lines, applied.next);
  assert.throws(() => parseProject(JSON.stringify({ ...project, version: 5 })));
  assert.equal(withRotation(project, page, 90).version, 6);
  assert.equal(applyRows([before], area, cuts, before.id, 'B', 3, () => 'no', plan), undefined);
  // One line can be corrected too, without discarding its transcription.
  const single = applyRows([before], area, [], before.id, 'B', 0, () => 'no', plan)!;
  assert.equal(single.next.length, 1);
  assert.equal(single.next[0].text, before.text);
});

test('strip membership and geometry remain aligned through quarter-turns', () => {
  const area = { x: 15, y: 30, width: 100, height: 150 };
  for (const angle of [0, 90, 180, 270] as const) {
    const plan = stripPlan(area, { slant: -14, bend: 20 }, angle);
    const corrected = applyRows([], area, [30, 60], undefined, 'A', 3, (() => { let n = 0; return () => 's' + ++n; })(), plan)!;
    for (const row of corrected.next) {
      const strip = row.strip!;
      assert.equal(Math.max(...strip.tops) + strip.height, row.box.height);
      const sourceBox = toSource(row.box, { width: 500, height: 500 }, angle);
      assert.deepEqual(toView(sourceBox, { width: 500, height: 500 }, angle), row.box);
      const h = row.box.height;
      const v = (strip.tops[4] + strip.height / 2) / h;
      for (const delta of [0, 90, 180, 270]) {
        const view = (angle + delta) % 360 as 0 | 90 | 180 | 270;
        const [u1, v1] = delta === 90 ? [1 - v, .5] : delta === 180 ? [.5, 1 - v] : delta === 270 ? [v, .5] : [.5, v];
        assert.ok(stripContains(strip, u1, v1, view));
        assert.ok(stripPolygon(strip, view).every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
      }
    }
  }
});

test('curved strip matching masks adjacent ink, rejecting readings and hits outside the strip', () => {
  const page = { ...first, width: 100, height: 100 };
  const area = { x: 0, y: 0, width: 100, height: 100 };
  const plan = stripPlan(area, { slant: 30, bend: 30 }, 0);
  const corrected = applyRows([], area, [12], undefined, 'A', 2, (() => { let n = 0; return () => 'curve' + ++n; })(), plan)!.next[0];
  const ink = { width: 100, height: 100, mask: new Uint8Array(10000).fill(1) };
  const insideBox = { x: 45, y: Math.round(stripTop(plan.tops, .5)) + 2, width: 4, height: 4 };
  const outsideBox = { x: 45, y: 1, width: 4, height: 4 };
  const key = { ...verified, hand: 'A', box: insideBox };
  const outside = { ...key, id: 'outside-curve', box: outsideBox };
  const project = { ...emptyProject(), pages: [page], readings: [key, outside] };
  assert.deepEqual(lineReadings(project, page, corrected).map(r => r.id), [key.id]);
  const region = lineRegion(ink, page, corrected);
  const mask = region.query(project, key).page.mask;
  assert.equal(mask[insideBox.y * area.width + insideBox.x], 1);
  assert.equal(mask[outsideBox.y * area.width + outsideBox.x], 0);
  assert.deepEqual(region.onPage([{ box: insideBox, similarity: 95 }, { box: outsideBox, similarity: 95 }]).map(h => h.box), [insideBox]);

  const stored = withTranscript(project, page, [corrected]);
  for (const bad of [{ ...corrected.strip, height: 0 }, { ...corrected.strip, tops: [0] },
    { ...corrected.strip, rotation: 90 }, { ...corrected.strip, tops: Array(9).fill(1) }]) {
    const invalid = { ...stored, pages: [{ ...page, lines: [{ ...corrected, strip: bad }] }] };
    assert.throws(() => parseProject(JSON.stringify(invalid)));
  }
});

test('estimate periodic dense handwriting without empty gaps and map cuts into the original resolution', () => {
  for (const n of [3, 5, 9, 20, 45]) {
    const rows = Uint16Array.from({ length: 24 * n }, (_, y) =>
      Math.round(30 + 13 * Math.cos((y - 11) * 2 * Math.PI / 24) + 2 * Math.cos(y * 7)));
    const copy = rows.slice();
    const cuts = estimateLineCuts(rows.length * 3, 135, rows)!;
    assert.equal(cuts.length, n - 1);
    cuts.forEach((cut, i) => assert.ok(Math.abs(cut - 72 * (i + 1)) <= 6));
    assert.deepEqual(rows, copy);
  }
});

test('estimated gaps follow uneven lines and a short final line, ignoring margins and rules', () => {
  const profile = new Uint16Array(200);
  profile.fill(42, 15, 27); profile.fill(56, 45, 65);
  profile.fill(38, 88, 105); profile.fill(18, 117, 131);
  profile.fill(100, 146, 151);
  profile[180] = 4;
  const cuts = estimateLineCuts(2000, 100, profile)!;
  assert.equal(cuts.length, 3);
  assert.ok(cuts[0] > 270 && cuts[0] < 450);
  assert.ok(cuts[1] > 650 && cuts[1] < 880);
  assert.ok(cuts[2] > 1050 && cuts[2] < 1170);
});

test('no estimated split for blank, sparse, solid, single, low-resolution or over-limit passages', () => {
  for (const rows of [new Uint16Array(90), new Uint16Array(90).fill(60),
    new Uint16Array(90).fill(50, 25, 50), Uint16Array.from({ length: 90 }, (_, i) => i % 4),
    new Uint16Array(90).fill(80, 5, 6).fill(80, 28, 29), new Uint16Array(1601),
    Uint16Array.from({ length: 1512 }, (_, i) => i % 6 < 3 ? 70 : 0)])
    assert.equal(estimateLineCuts(rows.length, 100, rows), undefined);
  const two = new Uint16Array(60).fill(60, 10, 23).fill(45, 39, 50);
  assert.equal(estimateLineCuts(60, 100, two)?.length, 1);
  assert.equal(estimateLineCuts(60, 8, two), undefined);
  assert.equal(estimateLineCuts(5, 100, two), undefined);
});

test('adding one divider preserves each neighbour and cannot create empty or excess lines', () => {
  const before = [10, 15, 60];
  assert.deepEqual(insertCut(100, before, 35.6), [10, 15, 36, 60]);
  assert.deepEqual(before, [10, 15, 60]);
  for (const bad of [0, -1, 15, 59.9, 100, NaN, Infinity]) assert.equal(insertCut(100, before, bad), before);
  const full = suggestCuts(1000, 250);
  assert.equal(insertCut(1000, full, 2), full);
});

test('dense ink can reveal a common slope despite filled gaps, while uniform noise stays flat', () => {
  const size = { width: 168, height: 280 }, area = { ...size, x: 0, y: 0 };
  const plan = stripPlan(area, { slant: 5, bend: -2 }, 0);
  function sample(amplitude: number) {
    let seed = 123456;
    const mask = Uint8Array.from({ length: size.width * size.height }, (_, i) => {
      const t = (i % size.width + .5) / size.width;
      const y = Math.floor(i / size.width) - Math.round(stripTop(plan.tops, t));
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Number(seed / 2 ** 32 < .5 - amplitude * Math.cos(2 * Math.PI * y / 14));
    });
    return { ...size, mask };
  }
  const dense = sample(.2), noise = sample(0);
  const correction = estimateStraightening(dense, size, area);
  assert.ok(Math.abs(correction.slant - 5) <= 1 && Math.abs(correction.bend + 2) <= 1, JSON.stringify(correction));
  const flat = flattenedInk(dense, size, area, stripPlan(area, correction, 0));
  const profile = inkRows(flat, flat, { x: 0, y: 0, width: flat.width, height: flat.height });
  assert.equal(estimateLineCuts(flat.height, flat.width, profile)?.length, 18);
  assert.deepEqual(estimateStraightening(noise, size, area), { slant: 0, bend: 0 });
  assert.equal(estimateLineCuts(size.height, size.width, inkRows(noise, size, area)), undefined);
});

function pageFixture(lines: TranscriptLine[] = []) {
  const width = 240, height = 100, mask = new Uint8Array(width * height);
  for (const top of [8, 58]) for (let y = top; y < top + 24; y++) {
    mask.fill(1, y * width + 10, y * width + 50);
    mask.fill(1, y * width + 130, y * width + 220);
  }
  const image = { width, height, mask };
  const page = { ...first, width, height, lines };
  const box = { x: 8, y: 5, width: 45, height: 30 };
  const key = { ...word, literal: 'Anno', box, sample: sampleInk(image, box)! };
  const project = { ...emptyProject(), pages: [page, second], readings: [key] };
  const frames = [0, 50].map(y => ({ x: 0, y, width, height: 45 }));
  const options: PageOptions = { mode: 'word', detect: true, hand: 'A', rtl: false };
  const controller = new AbortController();
  const steps: number[] = [];
  let i = 0;
  const run = (progress = (done: number) => { steps.push(done); }) =>
    transcribePage(project, page, image, options, controller.signal, async () => frames, () => 'new' + ++i, progress);
  return { key, project, page, options, frames, controller, steps, run };
}

test('page draft uses the framed example itself, marks unknown ink, follows reading direction and never self-verifies', async () => {
  const { run, project, page, options, steps } = pageFixture();
  const { rows, limited } = await run();
  assert.equal(limited, false);
  assert.deepEqual(steps, [0, 1, 2]);
  assert.deepEqual(rows.map(r => [r.state, r.line.text, r.matched, r.total]), Array(2).fill(['draft', 'Anno […]', 1, 2]));
  assert.equal(rows[0].gaps[0].left, 90);
  assert.deepEqual(page.lines, []);
  assert.equal(project.readings.length, 1);
  const draft = withTranscript(project, page, reviewedLines(rows, {}));
  assert.equal(draft.version, 7);
  assert.equal(transcriptText(draft), '');
  assert.deepEqual(parseProject(JSON.stringify(draft)), draft);
  options.rtl = true;
  const reversed = await run();
  assert.equal(reversed.rows[0].line.text, '[…] Anno');
  assert.deepEqual(reversed.rows[0].gaps, rows[0].gaps);
});

test('page draft abstains on conflicting readings and does not mix hands or infer unknown words', async () => {
  const { run, options, project, key } = pageFixture();
  project.readings.push({ ...key, id: 'conflict', literal: 'Anni' });
  assert.deepEqual((await run()).rows.map(r => r.state), ['unread', 'unread']);
  options.hand = 'B';
  assert.deepEqual((await run()).rows.map(r => [r.state, r.line.text]), [['noKeys', ''], ['noKeys', '']]);
  options.hand = 'A';
  options.mode = 'group';
  project.readings = [{ ...key, kind: 'group', literal: 'An' }];
  assert.deepEqual((await run()).rows.map(r => r.line.text), ['An[…]', 'An[…]']);
});

test('page review resumes drafts without replacing them, protects verified text and skips excluded frames', async () => {
  const { frames } = pageFixture();
  const saved = { ...line, box: frames[0] };
  const pending = { ...line, id: 'pending', box: frames[1], text: 'Manual', verified: false };
  const { run } = pageFixture([pending, saved]);
  const { rows } = await run();
  assert.deepEqual(rows.map(r => r.state), ['existing', 'protected']);
  assert.deepEqual(reviewedLines(rows, {}), [pending, saved]);
  assert.deepEqual(reviewedLines(rows, { L1: { text: 'overwrite', verified: false },
    pending: { text: 'discarded', verified: true, excluded: true } }), [pending, saved]);
  assert.equal(nextReview(rows, {}, -1), 0);
  assert.equal(nextReview(rows, {}, 0, true), -1);
  assert.equal(nextReview(rows, { pending: { text: 'Manual', verified: true } }, 0), -1);
  const next = await pageFixture([saved]).run();
  assert.deepEqual(next.rows.map(r => r.state), ['protected', 'draft']);
  assert.equal(nextReview(next.rows, {}, 1, true), 1);
  assert.deepEqual(reviewedLines(next.rows, { new1: { text: '', verified: false, excluded: true } }), [saved]);
  assert.equal(reviewedLines(next.rows, { new1: { text: '[…] […]', verified: true } })[1].verified, false);
  assert.throws(() => reviewedLines(next.rows, { new1: { text: 'a\nb', verified: true } }), RangeError);
});

test('page review keeps line-specific divisions and strips, locks incompatible orientations and respects project capacity', async () => {
  const { frames } = pageFixture();
  const frame: TranscriptLine = { ...line, box: frames[0], text: '', verified: false,
    parts: { mode: 'word', rotation: 0, cuts: [84] }, strip: { rotation: 0, tops: Array(9).fill(0), height: 45 } };
  const { run, project, options } = pageFixture([frame]);
  options.mode = 'group';
  options.detect = false;
  const { rows } = await run();
  assert.deepEqual(rows.map(r => r.line), [{ ...frame, text: 'Anno […]' }]);
  assert.deepEqual(reviewedLines(rows, { L1: { text: '', verified: false, excluded: true } }), [frame]);
  const rotated = pageFixture([{ ...frame, strip: undefined, parts: { mode: 'word', rotation: 90, cuts: [20] } }]);
  assert.equal((await rotated.run()).rows[0].state, 'orientation');
  options.detect = true;
  for (let i = 0; i < 20; i++) project.pages.push({ ...second, sha256: String(i), lines: Array(i ? 250 : 249).fill(line) });
  const result = await run();
  assert.equal(result.limited, true);
  assert.equal(result.rows.length, 1);
});

test('aborting page preparation halfway or before detection never changes the source', async () => {
  const { run, controller, project } = pageFixture();
  const before = JSON.stringify(project);
  await assert.rejects(run(n => { if (n === 1) controller.abort(); }), { name: 'AbortError' });
  await assert.rejects(run(), { name: 'AbortError' });
  assert.equal(JSON.stringify(project), before);
});

function handwritingFixture() {
  const width = 160, height = 180, mask = new Uint8Array(width * height);
  const image = { width, height, mask };
  const labels = ['ima', 'mai', 'mxi', 'mai'];
  const widths: Record<string, number> = { m: 22, a: 12, i: 4, x: 9 };
  const boxes = labels.map((text, index) => {
    let x = 5;
    const top = 5 + index * 45;
    return [...text].map(letter => {
      const w = widths[letter];
      for (let y = 0; y < 24; y++) for (let k = 0; k < w; k++) {
        const dark = letter === 'i' ? y < 4 || y >= 7 :
          letter === 'a' ? y >= 6 && (y < 9 || y > 20 || y >= 13 && (k < 3 || y < 16) || k >= 9) :
          letter === 'm' ? y >= 6 && (y < 10 || k < 4 || k >= 9 && k < 13 || k >= 18) : true;
        if (dark) mask[(top + y) * width + x + k] = 1;
      }
      const box = { x, y: top, width: w, height: 24 };
      x += w + 3;
      return box;
    });
  });
  // Unseen samples differ from the teaching row. The last row is joined.
  mask[58 * width + 10] = 0;
  mask.fill(1, 157 * width + 26, 157 * width + 32);
  mask.fill(1, 157 * width + 41, 157 * width + 46);
  const lines = labels.map((text, i): TranscriptLine => ({ ...line, id: 'line-' + i,
    box: { x: 0, y: i * 45, width, height: 38 }, verified: !i, text: i ? '' : text }));
  const page = { ...first, width, height, lines };
  const project = { ...emptyProject(), version: 3 as const, pages: [page, second], readings: [] as Reading[] };
  const options: PageOptions = { hand: 'A', mode: 'word', rtl: false, spell: true, detect: false };
  const run = () => transcribePage(project, page, image, options, new AbortController().signal,
    async () => assert.fail(), () => assert.fail(), () => {});
  const keys = [...labels[0]].map((literal, i): Reading => ({ ...verified, id: 'glyph-' + i, page: second.sha256,
    kind: 'letter', literal, box: boxes[0][i], sample: sampleInk(image, boxes[0][i]) }));
  return { image, page, project, options, run, boxes, keys };
}

test('reads an unseen word from a verified line, including thin connections and a localised unknown', async () => {
  const { project, run, options, page } = handwritingFixture();
  const before = JSON.stringify(project);
  const { rows } = await run();
  assert.deepEqual(rows.map(r => r.line.text), ['ima', 'mai', 'm[…]i', 'mai']);
  assert.deepEqual(rows[1].spellings?.[0].matches.map(m => [m.text, m.source.word, m.source.line]),
    [['m', 'ima', 1], ['a', 'ima', 1], ['i', 'ima', 1]]);
  assert.equal(rows[2].gaps.length, 1);
  assert.equal(rows[2].gaps[0].left > 22 && rows[2].gaps[0].right < 46, true);
  assert.equal(nextReview(rows, {}, -1, true), 2);
  assert.equal(JSON.stringify(project), before);
  const saved = withTranscript(project, page, reviewedLines(rows, {}));
  assert.equal(saved.readings.length, 0);
  assert.equal(transcriptText(saved), first.source + '\nima\n\n\n');
  assert.ok(!JSON.stringify(saved).includes('similarity'));
  options.spell = false;
  assert.equal((await run()).rows[1].state, 'noKeys');
});

test('verified letters from another leaf work across word boundaries and preserve RTL order and combining marks', async () => {
  const { project, keys, page, run, options } = handwritingFixture();
  page.lines[0].verified = false;
  project.readings = keys;
  keys[2].literal = 'a\u0301';
  options.rtl = true;
  const { rows } = await run();
  assert.equal(rows[1].line.text, 'ia\u0301m');
  assert.deepEqual(rows[1].spellings?.[0].matches.map(m => m.source.page), Array(3).fill(second.sha256));
  assert.equal(rows[2].line.text, 'i[…]m');
  page.lines[1].hand = 'B';
  assert.equal((await run()).rows[1].state, 'noKeys');
});

test('ambiguous letters, conflicting ligature paths and explicitly rejected shapes remain open', async () => {
  const { project, keys, page, run, boxes, image } = handwritingFixture();
  page.lines[0].verified = false;
  project.readings = [...keys, { ...keys[1], literal: 'rn', id: 'rival', kind: 'ligature' }];
  assert.equal((await run()).rows[1].line.text, '[…]ai');
  const box = { ...boxes[1][0], width: 37 };
  const joined: Reading = { ...keys[1], kind: 'ligature', id: 'joined', sample: sampleInk(image, box), literal: 'na' };
  project.readings = [...keys, joined];
  assert.equal((await run()).rows[1].line.text, '[…]i');
  joined.literal = 'ma';
  assert.equal((await run()).rows[1].line.text, 'mai');
  project.readings = [...keys, { ...keys[2], id: 'rejection', page: first.sha256, box: boxes[1][1],
    status: 'rejected', literal: '', sample: undefined, proposal: { key: keys[2].id, text: 'a', kind: 'letter', similarity: 95 } }];
  assert.equal((await run()).rows[1].line.text, 'm[…]i');
});

test('does not learn from drafts, gaps, uncertain or misaligned text and respects a verified whole word', async () => {
  const { page, run, project, keys, image } = handwritingFixture();
  for (const [verified, text] of [[false, 'ima'], [true, 'im[…]'], [true, 'imiſ'], [true, 'im']] as const) {
    Object.assign(page.lines[0], { verified, text });
    assert.equal((await run()).rows[1].state, 'noKeys');
  }
  project.readings = keys.map(k => ({ ...k, status: 'uncertain', sample: undefined }));
  assert.equal((await run()).rows[1].state, 'noKeys');
  const box = page.lines[1].box;
  project.readings = [...keys, { ...word, literal: 'maÿ', box, sample: sampleInk(image, box) }];
  assert.equal((await run()).rows[1].line.text, 'maÿ');
  project.readings = [{ ...word, literal: 'ima', box: page.lines[0].box, sample: sampleInk(image, page.lines[0].box) }];
  assert.equal((await run()).rows[1].line.text, 'mai');
});

test('letter recognition can be stopped and never returns a truncated best guess when the work limit is hit', async () => {
  const { page, image } = handwritingFixture();
  const controller = new AbortController(), { signal } = controller;
  const alphabet = await learnLetters(page, image, 'A', [], false, signal);
  const row = page.lines[1], analysis = partAnalysis(image, page, row);
  const budget = { ...letterBudget(), comparisons: 3 };
  const run = () => spellWord(analysis, row, { left: 0, right: row.box.width }, alphabet, page.sha256, false, signal, budget);
  assert.equal(await run(), undefined);
  assert.equal(budget.limited, true);
  controller.abort();
  await assert.rejects(run(), { name: 'AbortError' });
  await assert.rejects(learnLetters(page, image, 'A', [], false, signal), { name: 'AbortError' });
});

test('only an explicitly selected teaching leaf contributes verified lines and source boxes undo its rotation', async () => {
  const { page, options, project, run, image, boxes } = handwritingFixture();
  const original = { ...second, width: page.height, height: page.width, rotation: 90 as const };
  const teacher = { ...original, lines: [{ ...page.lines[0], box: toSource(page.lines[0].box, original, 90) }] };
  project.pages[1] = teacher;
  page.lines[0].verified = false;
  assert.equal((await run()).rows[1].state, 'noKeys');
  options.reference = { page: teacher, ink: image };
  const { rows } = await run();
  assert.equal(rows[1].line.text, 'mai');
  const source = rows[1].spellings![0].matches[0].source;
  assert.equal(source.page, teacher.sha256);
  assert.deepEqual(source.box, toSource({ ...boxes[0][1], y: 11, height: 18 }, original, 90));
  teacher.lines[0].hand = 'B';
  assert.equal((await run()).rows[1].state, 'noKeys');
  teacher.lines[0].hand = 'A';
  teacher.lines[0].verified = false;
  assert.equal((await run()).rows[1].state, 'noKeys');
});

test('a saved letter division can teach a connected word while an unsegmented continuous mark cannot', async () => {
  const { page, image, run } = handwritingFixture();
  image.mask.fill(1, 21 * image.width + 8, 21 * image.width + 13);
  image.mask.fill(1, 21 * image.width + 33, 21 * image.width + 38);
  assert.equal((await run()).rows[1].state, 'noKeys');
  page.lines[0].parts = { mode: 'group', cuts: [10, 35], rotation: 0 };
  const alphabet = await learnLetters(page, image, 'A', [], false, new AbortController().signal);
  assert.deepEqual(alphabet.examples.map(e => e.literal), ['i', 'm', 'a']);
});

test('letter recognition keeps a thin arch inside a word while preserving a real space at two resolutions', () => {
  for (const scale of [1, 2]) {
    const width = 70 * scale, height = 28 * scale;
    const mask = new Uint8Array(width * height);
    for (let x = 0; x < width; x++) {
      const col = Math.floor(x / scale);
      if (col >= 28 && col < 42) continue;
      const arch = col >= 9 && col < 18;
      for (let y = 0; y < (arch ? 3 : 28) * scale; y++) mask[y * width + x] = 1;
    }
    const parts = partGaps({ width, height, mask }, 280, height, true);
    assert.deepEqual(parts.cuts(parts.minimum('word')), [140]);
  }
});

test('CTC sums valid alignments, requires a blank between repeats and differentiates the logits', () => {
  const logits = [.3, .7, .2, -.8, -.1, .9, -.2, .5, .4, .3, -.2, .8];
  function evaluate(values: number[], labels: number[]) {
    const logP = values.map((value, i) => {
      const start = i - i % 3;
      return value - Math.log(values.slice(start, start + 3).map(Math.exp).reduce((a, b) => a + b));
    });
    return ctc(Float64Array.from(logP), 3, labels);
  }
  for (const labels of [[1, 1], [1, 2]]) {
    const { gradient } = evaluate(logits, labels);
    for (let i = 0; i < logits.length; i++) {
      const loss = (d: number) => evaluate(logits.map((v, j) => i === j ? v + d : v), labels).loss;
      assert.ok(Math.abs((loss(.00001) - loss(-.00001)) / .00002 - gradient[i]) < 1e-8);
    }
  }
  const scores = new Float64Array(6).fill(-Math.log(2));
  assert.ok(Math.abs(ctc(scores, 2, [1, 1]).loss - Math.log(8)) < 1e-10);
  assert.throws(() => ctc(scores.slice(0, 4), 2, [1, 1]), RangeError);
});

function joinedRows(): TrainingJob {
  const words = ['TIL', 'LLT', 'ILT', 'TLI', 'LIT', 'ITL', 'TILT', 'TTL'];
  const width = 48, height = words.length * 15, mask = new Uint8Array(width * height);
  const lines = words.map((word, i) => {
    const top = 15 * i;
    for (const [j, letter] of [...word].entries()) for (let y = 0; y < 12; y++) for (let x = 0; x < 8; x++) {
      if (letter === 'L' ? y >= 10 || x < 2 : letter === 'T' && y < 2 || x === 3 || x === 4)
        mask[(top + y) * width + 9 * j + x] = 1;
    }
    // A held-out accented I is visually different from the plain training I.
    if (i === 6) for (let k = 0; k < 5; k++) {
      const col = (top + k) * width + 9;
      mask[col + 3] = mask[col + 4] = 0;
      if (k < 3) mask[col + 6 - k] = mask[col + 7 - k] = 1;
    }
    const bridge = (top + 8) * width;
    mask.fill(1, bridge, bridge + word.length * 9);
    return { id: 'joined-' + i, hand: 'A', box: { x: 0, y: top, width, height: 12 },
      verified: i < 6, text: i < 6 ? word : '' };
  });
  return { action: 'train', hand: 'A', rtl: false,
    page: { ...first, width, height, lines }, ink: { width, height, mask } };
}

test('local convolutional HTR reads novel uncut lines, resumes weights, learns a correction and never auto-verifies', async () => {
  const job = joinedRows(), { ink, page } = job;
  const { model, used, exact } = trainHtr(job);
  assert.ok(model);
  assert.equal(used, 6);
  assert.equal(exact, 6);
  assert.deepEqual(model.alphabet, ['T', 'I', 'L']);
  const copy = JSON.stringify(model);
  const options: PageOptions = { mode: 'word', hand: 'A', detect: false, rtl: false,
    neural: validateModel(JSON.parse(copy), 'A', false) };
  const draft = await transcribePage({ ...emptyProject(), pages: [page] }, page, ink, options,
    new AbortController().signal, async () => assert.fail(), () => assert.fail(), () => {}, async task => readHtr(task));
  assert.deepEqual(draft.rows.slice(6).map(r => [r.state, r.line.text, r.line.verified]),
    [['neural', 'TILT', false], ['neural', 'TTL', false]]);
  assert.equal(page.lines![6].text, '');
  const target = page.lines![6];
  const strip = { tops: Array(9).fill(0), height: 12, rotation: 0 as const };
  const mixed: TranscriptLine[] = [
    { ...target, hand: 'B' }, { ...target, text: 'My draft' }, { ...target, text: 'Verified', verified: true },
    { ...target, strip: { ...strip, rotation: 180 } }, { ...target, strip },
  ];
  assert.deepEqual(readHtr({ action: 'read', model, page, ink, lines: mixed }).suggestions, ['', '', '', '', 'TILT']);
  const lines = reviewedLines(draft.rows, { 'joined-6': { verified: true, text: 'TI\u0301LT' } });
  assert.equal(lines[7].verified, false);
  const testPage = { ...page, lines: lines.slice(6) };
  assert.deepEqual(evaluateHtr({ action: 'evaluate', page: testPage, ink, model }),
    { errors: 1, characters: 4, lines: 1, unread: 0 });
  assert.deepEqual(evaluateHtr({ action: 'evaluate', page: testPage, ink: { ...ink, mask: ink.mask.map(() => 0) }, model }),
    { errors: 4, characters: 4, lines: 1, unread: 1 });
  assert.equal(characterErrors(['ő', ' ', 'ſ'], 'o\u030bſ'), 1);
  assert.equal(characterErrors(['a'], 'aaa'), 2);
  const next = trainHtr({ ...job, previous: model, page: { ...page, lines } });
  assert.equal(next.used, 7);
  assert.deepEqual(next.model?.alphabet, ['T', 'I', 'L', 'Í']);
  assert.equal(next.model?.rounds, 2);
  assert.notDeepEqual(next.model?.weights.slice(0, 50), model.weights.slice(0, 50));
  assert.equal(JSON.stringify(model), copy);
  assert.deepEqual(readHtr({ action: 'read', page, ink, model: next.model!, lines: [page.lines![6]] }).suggestions, ['TÍLT']);
});

test('HTR filters hands, incomplete, unverified, misoriented and impossible training examples and rejects unsafe models', () => {
  const job = joinedRows(), { page } = job, source = page.lines![0];
  const lines: TranscriptLine[] = [
    { ...source, hand: 'B' }, { ...source, text: 'TI[…]T' }, { ...source, verified: false },
    { ...source, parts: { mode: 'word', rotation: 90, cuts: [] } }, { ...source, text: 'x'.repeat(129) },
    { ...source, text: 'a'.repeat(16) }, { ...source, text: '\u0301' },
  ];
  assert.deepEqual(trainHtr({ ...job, page: { ...page, lines } }), { used: 0, exact: 0, skipped: 1 });
  assert.deepEqual(teachingText({ ...source, text: ' o\u030b ſa\u0308 ' }, page, 'A'), ['ő', ' ', 'ſ', 'ä']);
  const model = { format: 'omi-line-htr', version: 1, rounds: 1, rtl: false, hand: 'A', alphabet: ['a', 'b'],
    weights: Array(weightCount(2)).fill(0) };
  for (const patch of [{ hand: 'B' }, { rtl: true }, { version: 2 }, { alphabet: ['a', 'a'] },
    { alphabet: ['a', '\n'] }, { alphabet: ['a', '\u202e'] }, { weights: [] }, { source: 'page' },
    { weights: [NaN, ...model.weights.slice(1)] }, { weights: [33, ...model.weights.slice(1)] }])
    assert.throws(() => validateModel({ ...model, ...patch }, 'A', false));
  const checked = validateModel(model, 'A', false);
  assert.throws(() => trainHtr({ ...job, previous: checked, rtl: true }));
  assert.throws(() => trainHtr({ ...job, previous: checked, hand: 'B' }));
  assert.deepEqual(readHtr({ action: 'read', model: checked, ink: job.ink, page, lines }).suggestions, lines.map(() => ''));
  assert.equal(features({ width: 10, height: 20, mask: new Uint8Array(200) }, false), undefined);
  assert.equal(features({ width: 10, height: 20, mask: new Uint8Array(200).fill(1) }, false), undefined);
});

test('HTR uses a chosen rotated teaching page, honours the reading direction and cancels without applying a result', async () => {
  const job = joinedRows(), { ink, page } = job;
  const blank = { ...second, width: page.width, height: page.height, lines: page.lines!.slice(6) };
  const rotated: PageInfo = { ...page, rotation: 90, width: page.height, height: page.width,
    lines: page.lines!.map(r => ({ ...r, box: toSource(r.box, orientedSize(page, 90), 90) })) };
  const { model, used } = trainHtr({ ...job, page: blank, reference: { ink, page: rotated } });
  assert.equal(used, 6);
  assert.ok(model);
  assert.deepEqual(readHtr({ action: 'read', page: blank, ink, model, lines: blank.lines }).suggestions, ['TILT', 'TTL']);
  const ltr = features(ink, false)!, rtl = features(ink, true)!;
  for (let i = 0; i < ltr.steps; i++) assert.deepEqual(ltr.pixels.slice((3 + i) * 12, (4 + i) * 12),
    rtl.pixels.slice((rtl.steps + 2 - i) * 12, (rtl.steps + 3 - i) * 12));
  const controller = new AbortController();
  await assert.rejects(() => transcribePage(emptyProject(), blank, ink,
    { hand: 'A', mode: 'word', detect: false, rtl: false, neural: model }, controller.signal,
    async () => assert.fail(), () => assert.fail(), () => {}, async task => {
      controller.abort();
      return readHtr(task);
    }), { name: 'AbortError' });
  assert.equal(blank.lines[0].text, '');
});

test('automatic page contrast removes faint show-through on both sides of a tile boundary', () => {
  const width = 864, height = 60, rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (y % 6 === 1 || y === 12) {
      const start = (y * width + x) * 4;
      rgba.fill(y === 12 ? 42 : 228, start, start + 3);
    }
  }
  const input = { width, height, rgba };
  const clean = pageInk({ ...input, contrast: 'auto' });
  assert.equal(clean.mask.reduce((n, k) => n + k, 0), width);
  assert.ok(clean.mask.subarray(12 * width, 13 * width).every(k => k === 1));
  assert.equal(pageInk({ ...input, contrast: 18 }).mask[width + 800], 1);
  assert.throws(() => pageInk({ ...input, contrast: 0 }));
});

test('medieval Latin binds the head to the bundled encoder and isolates verified corrections by hand', () => {
  const job = joinedRows(), { ink, page } = job, source = page.lines![6];
  const base = pretrainedModel('A', 'medieval');
  assert.equal(base.version, 2);
  const bytes = readFileSync(new URL('../src/modules/palaeography/medievalLatin.json', import.meta.url));
  assert.equal(base.encoder, 'omi-medieval-latin-' + createHash('sha256').update(bytes).digest('hex'));
  assert.equal(base.rounds, 0);
  assert.deepEqual(validateModel(JSON.parse(JSON.stringify(base)), 'A', false), base);
  assert.throws(() => validateModel(base, 'B', false));
  assert.throws(() => validateModel(base, 'A', true));
  for (const patch of [{ encoder: 'unknown' }, { rtl: true }, { rounds: -1 }, { alphabet: base.alphabet.slice().reverse() },
    { weights: base.weights.slice(1) }, { credit: '' }, { url: 'https://example.invalid' }])
    assert.throws(() => validateModel({ ...base, ...patch }, 'A', false));
  const correction = { ...source, text: 'Ő', verified: true };
  const lines = [correction, { ...correction, hand: 'B', text: 'Űr' }, { ...source, text: 'Ár' },
    { ...correction, text: 'a[…]b' }, { ...correction, text: 'a�b' }];
  const result = trainHtr({ ...job, previous: base, page: { ...page, lines } });
  assert.equal(result.used, 1);
  const adapted = validateModel(result.model, 'A', false);
  assert.equal(adapted.version, 2);
  assert.equal(adapted.encoder, base.encoder);
  assert.equal(adapted.rounds, 1);
  assert.deepEqual(adapted.alphabet, [...base.alphabet, 'Ő']);
  assert.notDeepEqual(adapted.weights.slice(0, base.weights.length), base.weights);
  const read = (model: typeof adapted) => readHtr({ action: 'read', page, ink, model, lines: [source] }).suggestions[0];
  assert.notEqual(read(base), correction.text);
  assert.equal(read(adapted), correction.text);
  assert.deepEqual(base, pretrainedModel('A', 'medieval'));
  assert.deepEqual(teachingText({ ...correction, text: 'b\uf1ac' }, page, 'A'), ['b', '\uf1ac']);
  assert.equal(teachingText({ ...correction, text: '\ue001' }, page, 'A'), undefined);
  // A predicted out-of-vocabulary symbol becomes an explicit, unteachable gap.
  const unknown = pretrainedModel('A', 'medieval');
  unknown.weights.fill(0);
  unknown.weights[unknown.weights.length - 1] = 1;
  assert.deepEqual(readHtr({ action: 'read', page, ink, model: unknown,
    lines: [source, correction, { ...source, hand: 'B' }] }).suggestions, ['[…]', '', '']);
});

test('historical HTR readers reject swapped encoders, labels and credits and keep local heads independent', () => {
  const job = joinedRows();
  const filenames = { medieval: 'medievalLatin', bullinger: 'bullingerLatin', hanse: 'hanseGerman', mikes: 'hungarianSynthetic' };
  const encoders = new Set<string>();
  for (const profile of profiles) {
    const model = pretrainedModel('A', profile);
    const bytes = readFileSync(new URL('../src/modules/palaeography/' + filenames[profile] + '.json', import.meta.url));
    assert.ok(model.encoder.endsWith('-' + createHash('sha256').update(bytes).digest('hex')));
    encoders.add(model.encoder);
    const copy = validateModel(JSON.parse(JSON.stringify(model)), 'A', false);
    assert.equal(profileOf(copy), profile);
    const other = pretrainedModel('A', profile === 'medieval' ? 'mikes' : 'medieval');
    assert.throws(() => validateModel({ ...copy, credit: other.credit }, 'A', false));
    assert.throws(() => validateModel({ ...copy, encoder: other.encoder }, 'A', false));
    assert.throws(() => validateModel({ ...copy, alphabet: [...copy.alphabet].reverse() }, 'A', false));
    assert.throws(() => validateModel(copy, 'B', false));
    assert.throws(() => validateModel(copy, 'A', true));
    const frames = features(job.ink, false, profile)!;
    assert.throws(() => decodeHtr(frames, other));
    const adapted = trainHtr({ ...job, previous: copy });
    assert.equal(adapted.used, 6);
    assert.equal(profileOf(validateModel(adapted.model, 'A', false)), profile);
    assert.notDeepEqual(adapted.model!.weights, copy.weights);
    assert.deepEqual(copy, model);
    assert.deepEqual(pretrainedModel('A', profile), model);
  }
  assert.equal(encoders.size, 4);
  for (const c of 'áéíóöőúüűÁÉÍÓÖŐÚÜŰ') assert.ok(catalog.mikes.alphabet.includes(c));
});

test('automatic HTR checks compare identical held-out lines, flag a real regression and exclude test symbols', () => {
  const job = joinedRows();
  const firstRound = trainHtr(job);
  assert.deepEqual(firstRound.check, { source: 'training', lines: 6, characters: 18, before: undefined, after: 0, unread: 0 });
  const previous = firstRound.model!;
  const line = job.page.lines![6];
  const page = { ...job.page, lines: [...job.page.lines!.slice(0, 6), { ...line, verified: true, text: 'TÍLT' }] };
  // Deliberately conflicting annotations on two pages with the same letter forms.
  const validation = { ink: job.ink, page: { ...page, sha256: second.sha256, lines: [
    { ...line, verified: true, text: 'TILT' }, { ...line, id: 'foreign', hand: 'B', verified: true, text: 'Z' },
    { ...line, id: 'draft', text: 'Z' }, { ...line, id: 'unread', box: { ...line.box, width: 1 }, verified: true, text: 'Z' },
  ] } };
  const adapted = trainHtr({ ...job, previous, page, validation });
  assert.equal(adapted.model!.alphabet.includes('Z'), false);
  assert.deepEqual(adapted.check, { source: 'held-out', pageId: second.sha256, lines: 2, characters: 5, before: 1, after: 2, unread: 1 });
  assert.ok(regressed(adapted.check!));
  assert.equal(regressed({ ...adapted.check!, after: 1 }), false);
  assert.equal(regressed(firstRound.check!), false);
  assert.throws(() => trainHtr({ ...job, validation: job }), /Validation page/);
  assert.throws(() => trainHtr({ ...job, reference: validation, validation }), /Validation page/);
  assert.equal(trainHtr({ ...job, validation: { ...validation, page: second } }).check!.source, 'unavailable');
});

test('local HTR snapshots bind hand, direction, reader and undo round without retaining training data', () => {
  const previous = pretrainedModel('Kéz A', 'mikes');
  const model = { ...previous, rounds: 1 };
  const check = { source: 'held-out' as const, pageId: second.sha256, lines: 1, characters: 20, before: 2, after: 4, unread: 0 };
  const entries: Models = new Map([[handKey(model.hand, false), { selected: 'mikes', slots: new Map([
    ['mikes', { model, prior: previous, check }], ['hanse', { model: pretrainedModel(model.hand, 'hanse') }],
  ]) }]]);
  const rows = snapshot(entries);
  const loaded = restoreModels(structuredClone(rows));
  const saved = loaded.get(handKey(model.hand, false))!;
  assert.equal(saved.selected, 'mikes');
  assert.equal(loaded.has(handKey(model.hand, true)), false);
  assert.equal(saved.slots.size, 2);
  assert.deepEqual(saved.slots.get('mikes'), { model, prior: previous, check });
  assert.equal(saved.slots.get('hanse')!.prior, undefined);
  assert.equal(restoreModels([]).size, 0);
  assert.throws(() => restoreModels([rows[0], rows[0]]));
  for (const patch of [{ hand: 'B' }, { rtl: true }, { choice: 'own' }, { prior: model }, { prior: undefined },
    { prior: pretrainedModel(model.hand, 'hanse') }, { model: { ...model, weights: [NaN] } },
    { check: { ...check, after: -1 } }, { check: { ...check, characters: 0 } }])
    assert.throws(() => restoreModels([{ ...rows[0], ...patch }]));
});
