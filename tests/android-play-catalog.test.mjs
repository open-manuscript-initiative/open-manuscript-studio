import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlayCatalog } from '../src/i18n/playCatalog.ts';

test('Play fills untranslated labels and preserves reviewed labels and complete surfaces', () => {
  const en = { common: { save: 'Save', edit: 'Edit' }, interface: {
    buttons: { close: 'Close', more: ['More', 'Next'] }, help: { title: 'Help' },
  } };
  const local = { common: { save: 'Mentés', edit: 'Edit' } };
  const result = applyPlayCatalog(local, en, {
    '/common/save': 'Tárolás', '/common/edit': 'Szerkesztés', '/interface/buttons/more/1': 'Következő',
  });
  assert.equal(result.common.save, 'Mentés');
  assert.equal(result.common.edit, 'Szerkesztés');
  assert.deepEqual(result.interface.buttons, { close: 'Close', more: ['More', 'Következő'] });
  assert.equal(result.interface.help, undefined);
  assert.equal(local.common.edit, 'Edit');
  assert.equal(applyPlayCatalog(local, en, {}), local);
});
