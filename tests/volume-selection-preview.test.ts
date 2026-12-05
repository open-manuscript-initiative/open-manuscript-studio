import test from 'node:test';
import assert from 'node:assert/strict';
import { createVolumeHighlight, VOLUME_HIGHLIGHT_NAME } from '../src/editor/volumeSelectionPreview';

test('highlight replaces its own ranges and clears on invalid input', () => {
  const registry = new Map<string, unknown>();
  const highlight = createVolumeHighlight(registry, ranges => ({ ranges }));
  const range = {} as Range;
  assert.equal(highlight.render([range]), true);
  assert.deepEqual(registry.get(VOLUME_HIGHLIGHT_NAME), { ranges: [range] });
  assert.equal(highlight.render(null), false);
  assert.equal(registry.has(VOLUME_HIGHLIGHT_NAME), false);
});
test('cleanup never deletes a highlight replaced by a different owner', () => {
  const registry = new Map<string, unknown>();
  const highlight = createVolumeHighlight(registry, ranges => ({ ranges }));
  highlight.render([{} as Range]);
  const replacement = {};
  registry.set(VOLUME_HIGHLIGHT_NAME, replacement);
  highlight.clear();
  assert.equal(registry.get(VOLUME_HIGHLIGHT_NAME), replacement);
});
