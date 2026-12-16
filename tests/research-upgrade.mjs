import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { researchProjectGraph } from '../src/modules/genealogy/projectFile.ts';
import { parseStatisticalWorkspace } from '../src/modules/statistical-analysis/model.ts';
import { getHistoryArchiveSourcesStorageKey, readVisibleHistoryArchiveSources } from '../src/modules/history-archives/sourcePreferences.ts';
import { getDisciplineWorkspaceStorageKey } from '../src/modules/disciplineWorkspace.ts';

// Synthetic records generated with RC13 (caa790b39a5e3edeaca70264e9ad0abcab340590).
// Pin the old keys, binding and database layout independently of candidate code.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/research-upgrade-rc13.json', import.meta.url), 'utf8'));
export async function researchUpgrade(page, seed = false) {
  const { graphKey, project, statistics, archiveKey, sources } = fixture;
  const binding = { format: 'studio-research-project-binding', version: 1, projectId: project.projectId };
  const expected = { binding, project, statistics, sources: JSON.stringify(sources) };
  const actual = await page.evaluate(async ({ seed, graphKey, archiveKey, expected }) => {
    function records(name, keys, values, keyPath) {
      return new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open(name);
        open.onblocked = () => reject(Error('Blocked research database'));
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => {
          if (!seed) { open.transaction.abort(); return; }
          open.result.createObjectStore('workspaces', keyPath ? { keyPath } : undefined);
        };
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('workspaces', seed ? 'readwrite' : 'readonly');
            const store = tx.objectStore('workspaces');
            if (seed) values.forEach((value, i) => keyPath ? store.add(value) : store.add(value, keys[i]));
            const reads = keys.map(key => store.get(key));
            tx.onabort = () => reject(tx.error ?? Error('Research transaction aborted'));
            tx.oncomplete = () => resolve(reads.map(read => read.result));
          } catch (error) { reject(error); }
          finally { db.close(); }
        };
      });
    }
    const [binding, project] = await records('omi-research-graphs',
      [graphKey + ':project-binding-v1', graphKey + ':project-v1:' + encodeURIComponent(expected.project.projectId)],
      [expected.binding, expected.project]);
    const [statistics] = await records('omi-statistical-analysis', [expected.statistics.key], [expected.statistics], 'key');
    if (seed) globalThis.localStorage.setItem(archiveKey, expected.sources);
    return { binding, project, statistics, sources: globalThis.localStorage.getItem(archiveKey) };
  }, { seed, graphKey, archiveKey, expected });
  assert.deepEqual(actual, expected);
  if (seed) return;
  for (const [module, key] of [['genealogy', graphKey], ['statistical-analysis', statistics.key]])
    assert.equal(getDisciplineWorkspaceStorageKey('user:e2e-editor', 'default', 'org.omi.' + module), key);
  assert.deepEqual(researchProjectGraph(actual.project), project.resources[0].inline);
  assert.deepEqual(parseStatisticalWorkspace(JSON.stringify(actual.statistics.workspace)), statistics.workspace);
  assert.equal(getHistoryArchiveSourcesStorageKey('user:e2e-editor', 'default'), archiveKey);
  assert.deepEqual(readVisibleHistoryArchiveSources(actual.sources), sources);
}
