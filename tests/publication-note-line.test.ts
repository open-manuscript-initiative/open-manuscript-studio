import assert from 'node:assert/strict';
import test from 'node:test';
import { findPublicationNoteLine, measurePublicationSpacers, type PublicationFlowLine } from '../src/components/publicationPageLayout.ts';

// Recorded at the note-5 boundary in the browser's 18-note stress fixture.
const measured: PublicationFlowLine[] = [
  { textOffset: 425, top: 114.703125, height: 19 },
  { textOffset: 487, top: 131.375, height: 19 },
  { textOffset: 549, top: 150.703125, height: 19 },
];
const marker = { top: 150.046875, bottom: 162.140625 };

test('a raised note marker belongs to the current line when its top overlaps the preceding line', () => {
  assert.ok(marker.top < measured[1]!.top + measured[1]!.height);
  assert.ok(marker.top < measured[2]!.top);
  assert.equal(findPublicationNoteLine(measured, marker.bottom)?.textOffset, 549);
});

test('note line ownership is stable under fractional zoom and sheet translation', () => {
  for (const scale of [0.5, 0.75, 1, 2]) {
    for (const shift of [0, 500.25]) {
      const lines = measured.map(line => ({ ...line, top: line.top * scale + shift, height: line.height * scale }));
      assert.equal(findPublicationNoteLine(lines, marker.bottom * scale + shift)?.textOffset, 549);
    }
  }
});

test('note markers in table row units retain the row containing their lower edge', () => {
  const rows = [{ textOffset: 0, top: 0, height: 30 }, { textOffset: 1, top: 30, height: 30 }];
  assert.strictEqual(findPublicationNoteLine(rows, 36), rows[1]);
  assert.strictEqual(findPublicationNoteLine(rows, 20), rows[0]);
});

test('empty lines and markers outside or between measured ranges have bounded fallback behavior', () => {
  assert.equal(findPublicationNoteLine([], 10), undefined);
  const lines = [{ textOffset: 0, top: 10, height: 10 }, { textOffset: 20, top: 40, height: 10 }];
  assert.strictEqual(findPublicationNoteLine(lines, 0), lines[0]);
  assert.strictEqual(findPublicationNoteLine(lines, 70), lines[1]);
  assert.strictEqual(findPublicationNoteLine(lines, 35), lines[1]);
});

test('early note-line matching preserves original closest-line and tie rules', () => {
  const cases: PublicationFlowLine[][] = [
    Array.from({length:2000},(_,i)=>({textOffset:i*10,top:i*17.25,height:18})),
    [{textOffset:0,top:40,height:20},{textOffset:1,top:10,height:20},{textOffset:2,top:20,height:30}],
    [{textOffset:0,top:0,height:10},{textOffset:1,top:10,height:10}],
    [],
  ];
  for (const lines of cases) for (const markerBottom of [-1,0,10,20,30,40,50,100.5,999.5,5000,35000,NaN]) {
    const distance=(line:PublicationFlowLine)=>Math.max(line.top-markerBottom,markerBottom-line.top-line.height,0);
    const expected=lines.reduce<PublicationFlowLine|undefined>((nearest,line)=>!nearest||distance(line)<distance(nearest)?line:nearest,undefined);
    assert.strictEqual(findPublicationNoteLine(lines,markerBottom),expected);
  }
});

test('one synchronous spacer snapshot shares exact geometry across line, table and note calculations', () => {
  for (const rects of [
    [],
    [{top:20.25,height:12.5},{top:10,height:2.25},{top:20.25,height:3.75},{top:60,height:0}],
    Array.from({length:1000},(_,i)=>({top:(i%31)*17.25,height:i%9+0.125})),
  ]) {
    let reads=0;
    const elements=rects.map(rect=>({getBoundingClientRect(){reads++;return {...rect};}}));
    const measured=measurePublicationSpacers(elements);
    assert.equal(reads,rects.length);
    assert.equal(measured.totalHeight,rects.reduce((sum,rect)=>sum+rect.height,0));
    for (const top of [-1,0,10,10.5,10.5001,20.75,20.751,61,10000,NaN]) {
      assert.equal(measured.heightBefore(top),rects.filter(rect=>rect.top<top-0.5).reduce((sum,rect)=>sum+rect.height,0));
    }
    assert.equal(reads,rects.length);
    if(elements.length) {
      const next=measurePublicationSpacers(elements);
      assert.equal(reads,rects.length*2);
      assert.equal(next.totalHeight,measured.totalHeight);
    }
  }
});

test('ordered spacer prefix lookup preserves exact row geometry and strict fractional boundaries', () => {
  const rects = Array.from({ length: 2048 }, (_, i) => ({
    top: Math.floor(i / 2) * 17.125,
    height: (i % 7) * 0.1,
  }));
  let reads = 0;
  const snapshot = measurePublicationSpacers(rects.map(rect => ({
    getBoundingClientRect() { reads++; return rect; },
  })));
  const scan = (top: number) => rects.filter(rect => rect.top < top - 0.5).reduce((sum, rect) => sum + rect.height, 0);
  for (const rect of rects) {
    for (const delta of [0, 0.5, 0.50001]) {
      assert.equal(snapshot.heightBefore(rect.top + delta), scan(rect.top + delta));
    }
  }
  for (const top of [NaN, -Infinity, Infinity]) assert.equal(snapshot.heightBefore(top), scan(top));
  assert.equal(reads, rects.length);
  assert.equal(snapshot.totalHeight, scan(Infinity));
});
