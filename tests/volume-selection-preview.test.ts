import test from 'node:test';
import assert from 'node:assert/strict';
import { invalidatesVolumePreviewTransaction, blocksVolumeClipboardMutation, isVolumeLocalFormattingControl, blocksVolumePreviewKey, createVolumeHighlight, eligibleVolumePreviewViews, VOLUME_HIGHLIGHT_NAME } from '../src/editor/volumeSelectionPreview';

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

test('preview eligibility requires exact complete canonical owner coverage', () => {
  const entries = ['a', 'b'].map(rootSectionId => {
    const identity = {}, doc = {};
    return { owner: { rootSectionId, identity, doc }, view: { rootSectionId, identity,
      view: { state: { doc }, dom: { isConnected: true } } } };
  });
  const owners = entries.map(e => e.owner) as unknown as Parameters<typeof eligibleVolumePreviewViews>[0];
  const views = entries.map(e => e.view) as unknown as Parameters<typeof eligibleVolumePreviewViews>[1];
  assert.deepEqual(eligibleVolumePreviewViews(owners, [...views].reverse()), views);
  assert.deepEqual(eligibleVolumePreviewViews(null, views), []);
  assert.deepEqual(eligibleVolumePreviewViews(owners, views.slice(0, 1)), []);
  assert.deepEqual(eligibleVolumePreviewViews(owners, [views[0]!, views[0]!]), []);
  assert.deepEqual(eligibleVolumePreviewViews(owners, [{ ...views[0]!, identity: {} }, views[1]!]), []);
});

test('read-only volume preview blocks native mutation keys but preserves navigation and copy', () => {
  const key = (key: string, ctrlKey = false, metaKey = false) => ({ key, ctrlKey, metaKey, altKey: false, isComposing: false });
  for (const value of ['a', ' ', 'Backspace', 'Delete', 'Enter', 'Tab']) assert.equal(blocksVolumePreviewKey(key(value)), true);
  for (const value of ['b', 'i', 'u', 'x', 'v', 'z', 'y']) {
    assert.equal(blocksVolumePreviewKey(key(value, true)), true);
    assert.equal(blocksVolumePreviewKey(key(value, false, true)), true);
  }
  for (const value of ['Escape', 'ArrowLeft', 'PageDown', 'Shift']) assert.equal(blocksVolumePreviewKey(key(value)), false);
  assert.equal(blocksVolumePreviewKey(key('c', true)), false);
  assert.equal(blocksVolumePreviewKey({ ...key('Process'), isComposing: true }), true);
});

test('local formatting control detection covers header, publication and floating toolbars', () => {
  const target = (matches: boolean) => ({ closest(selector: string) {
    assert.equal(selector, '[data-editor-formatting-controls], .omi-rich-text-toolbar');
    return matches ? {} : null;
  } }) as unknown as EventTarget;
  assert.equal(isVolumeLocalFormattingControl(target(true)), true);
  assert.equal(isVolumeLocalFormattingControl(target(false)), false);
  assert.equal(isVolumeLocalFormattingControl(new EventTarget()), false);
  assert.equal(isVolumeLocalFormattingControl(null), false);
});

test('native clipboard mutation cannot bypass read-only volume preview through a context menu', () => {
  for (const type of ['cut', 'paste', 'drop']) {
    assert.equal(blocksVolumeClipboardMutation({ type, cancelable: true }, true, true), true);
    assert.equal(blocksVolumeClipboardMutation({ type, cancelable: true }, false, true), false);
    assert.equal(blocksVolumeClipboardMutation({ type, cancelable: true }, true, false), false);
  }
  assert.equal(blocksVolumeClipboardMutation({ type: 'copy', cancelable: true }, true, true), false);
  assert.equal(blocksVolumeClipboardMutation({ type: 'paste', cancelable: false }, true, true), false);
});

test('metadata and native selection transactions retain the logical document preview', () => {
  assert.equal(invalidatesVolumePreviewTransaction({ docChanged: false }), false);
  assert.equal(invalidatesVolumePreviewTransaction({ docChanged: true }), true);
});
