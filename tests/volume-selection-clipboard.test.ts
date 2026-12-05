import test from 'node:test';
import assert from 'node:assert/strict';
import { isVolumeCopyShortcut, writeVolumeClipboard } from '../src/editor/volumeSelectionClipboard';

test('copy recognizes only ordinary platform copy shortcuts', () => {
  const event = { key: 'c', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false };
  assert.equal(isVolumeCopyShortcut(event), true);
  assert.equal(isVolumeCopyShortcut({ ...event, ctrlKey: false, metaKey: true }), true);
  for (const extra of [{ key: 'x' }, { altKey: true }, { shiftKey: true }, { metaKey: true }, { isComposing: true }]) assert.equal(isVolumeCopyShortcut({ ...event, ...extra }), false);
});
test('copy writes both formats and consumes only successful clipboard events', () => {
  const data = new Map<string, string>();
  let prevented = false;
  const event = { clipboardData: { setData: (type: string, value: string) => data.set(type, value) } as unknown as DataTransfer, preventDefault: () => { prevented = true; } };
  const payload = { text: 'first\\nsecond', html: '<p>first</p><p><strong>second</strong></p>' };
  assert.equal(writeVolumeClipboard(event, payload), true);
  assert.equal(data.get('text/plain'), payload.text);
  assert.equal(data.get('text/html'), payload.html);
  assert.equal(prevented, true);
  prevented = false;
  assert.equal(writeVolumeClipboard({ ...event, clipboardData: null }, payload), false);
  assert.equal(prevented, false);
});
