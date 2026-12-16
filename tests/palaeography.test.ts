import assert from 'node:assert/strict';
import test from 'node:test';
import { pageInk, findSimilar, sampleInk } from '../src/modules/palaeography/matching.ts';
import { combineProject, emptyProject, parseProject, confirmedKeys, exclusions, mapBox, reviewedExcerpts, searchExamples,
  type PageInfo, type Reading } from '../src/modules/palaeography/model.ts';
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
  for (const bad of [{ pages: [] }, { pages: [first, first] }, { version: 3 }, { readings: [verified, verified] },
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
