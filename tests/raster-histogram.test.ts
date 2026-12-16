import assert from 'node:assert/strict';
import test from 'node:test';
import { HISTOGRAM_CHANNELS, histogramFraction, rasterHistogram } from '../src/model/rasterHistogram.ts';

test('bins each visible pixel in Rec. 709 luma and every RGB channel without changing the source', () => {
  const data = new Uint8ClampedArray([
    0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255,
    0, 255, 0, 128, 0, 0, 255, 255, 91, 91, 91, 255, 255, 255, 255, 0,
  ]);
  const before = data.slice();
  const result = rasterHistogram(data);
  assert.deepEqual(data, before);
  assert.equal(result.pixels, 6);
  for (const key of HISTOGRAM_CHANNELS) {
    assert.equal(result.bins[key].length, 256);
    assert.equal(result.bins[key].reduce((sum, count) => sum + count, 0), 6);
  }
  for (const bin of [0, 255, 54, 182, 18, 91]) assert.equal(result.bins.luma[bin], 1);
  assert.equal(result.bins.red[255], 2);
  assert.equal(result.bins.green[255], 2);
  assert.equal(result.bins.blue[255], 2);
  assert.deepEqual([result.black, result.white, result.channelLow, result.channelHigh], [1, 1, 4, 4]);
  assert.equal(histogramFraction(result.white, result.pixels), 1 / 6);
});

test('excluded transparent corners and empty samples cannot be reported as clipped pixels', () => {
  const result = rasterHistogram(new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 0]));
  assert.equal(result.pixels, 0);
  assert.deepEqual([result.black, result.white, result.channelLow, result.channelHigh], [0, 0, 0, 0]);
  assert.equal(histogramFraction(result.black, result.pixels), undefined);
  assert.throws(() => rasterHistogram(new Uint8ClampedArray(3)), RangeError);
});
