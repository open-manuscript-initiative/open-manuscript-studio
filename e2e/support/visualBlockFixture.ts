import { stageInsertBlocks } from '../../src/app/visualBlockActions';
import { createTableBlock } from '../../src/model/visualBlocks';

// Only Playwright loads this module. Loading it must never edit the manuscript.
declare global {
  interface Window { __omiInsertSyncedTable: () => boolean }
}

window.__omiInsertSyncedTable = () => stageInsertBlocks('source-section', 1, [
  createTableBlock([['A', 'B'], ['One', 'Two']], {}, 'synced-table'),
]);
