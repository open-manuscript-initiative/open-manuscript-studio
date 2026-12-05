import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleManuscript } from '../src/document/sampleManuscript';
import { prepareVolumeWorkingPublication, type VolumeWorkingStoreSnapshot } from '../src/editor/volumeWorkingFormatting';
import { createCoordinatedVolumePublisher } from '../src/editor/volumeCoordinatedPublication';

function fixture() {
  const base = createSampleManuscript();
  const sections = ['a', 'b'].map(id => ({ id, title: '', blocks: [{ id: id + '-block', type: 'paragraph', content: 'abcd' }] }));
  const manuscript = { ...base, sections, proofing: undefined };
  const publication = prepareVolumeWorkingPublication(manuscript, null, {
    manuscriptId: manuscript.id, baseRevisionId: manuscript.headRevisionId, beforeSections: sections,
    sections: sections.map(s => ({ ...s, blocks: s.blocks.map(b => ({ ...b, paragraphStyleId: 'body' })) })),
  })!;
  const current: VolumeWorkingStoreSnapshot = { hasOpenDocument: true, manuscript, pendingChangeSet: null };
  return { publication, current };
}
test('confirmed coordinated publication schedules exactly one checkpoint', () => {
  const { publication, current } = fixture();
  let state = current;
  let checkpoints = 0;
  const publisher = createCoordinatedVolumePublisher({
    read: () => state,
    publish(patch, validate) {
      assert.equal(validate(), true);
      state = { ...state, ...patch };
      return 'applied';
    },
    scheduleCheckpoint() { checkpoints++; assert.equal(state.manuscript, publication.manuscript); },
  });
  assert.equal(publisher.publish(publication), 'applied');
  assert.equal(publisher.publish(publication), 'blocked');
  assert.equal(checkpoints, 1);
});
test('blocked publication does not schedule checkpoint', () => {
  const { publication, current } = fixture();
  const publisher = createCoordinatedVolumePublisher({
    read: () => current, publish: () => 'blocked',
    scheduleCheckpoint() { assert.fail('unexpected checkpoint'); },
  });
  assert.equal(publisher.publish(publication), 'blocked');
  assert.equal(publisher.quarantined, false);
});
test('unconfirmed publication quarantines without checkpoint or retry', () => {
  const { publication, current } = fixture();
  let calls = 0;
  const publisher = createCoordinatedVolumePublisher({
    read: () => current, publish() { calls++; return 'applied'; },
    scheduleCheckpoint() { assert.fail('unexpected checkpoint'); },
  });
  assert.equal(publisher.publish(publication), 'uncertain');
  assert.equal(publisher.quarantined, true);
  assert.equal(publisher.publish(publication), 'blocked');
  assert.equal(calls, 1);
});
test('checkpoint exception after publication is uncertain and cannot be retried', () => {
  const { publication, current } = fixture();
  let state = current;
  const publisher = createCoordinatedVolumePublisher({
    read: () => state, publish(patch) { state = { ...state, ...patch }; return 'applied'; },
    scheduleCheckpoint() { throw new Error('timer unavailable'); },
  });
  assert.equal(publisher.publish(publication), 'uncertain');
  assert.equal(publisher.quarantined, true);
});
