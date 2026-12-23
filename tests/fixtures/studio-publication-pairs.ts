import { pathToFileURL } from 'node:url';
import { createGraphWorkspace, newGraphNode } from '../../src/modules/genealogy/model.ts';
import { createResearchProjectFile } from '../../src/modules/genealogy/projectFile.ts';
import { example } from '../../src/modules/mechanics/model.ts';
import { createMechanicsProject } from '../../src/modules/mechanics/project.ts';
import {
  approvePublication, codePublicationSource, graphMetadataPublicationSource, graphPublicationSource,
  mechanicsPublicationSource, previewPublication, privateEvidenceText,
  type PublicationSelection, type PublicationSource,
} from '../../src/modules/researchPublication/review.ts';

// Synthetic inputs only. Never accept a project, evidence file or path from a caller.
export async function syntheticPublicationPairs(observe?: (name: string, source: PublicationSource) => void) {
  const at = '2026-12-23T00:00:00.000Z';
  const pairs: { name: string; output: string; evidence: string }[] = [];
  async function add(name: string, source: PublicationSource, selection: PublicationSelection) {
    observe?.(name, source);
    const preview = await previewPublication(source, selection);
    const approved = approvePublication(preview, source, selection, true);
    pairs.push({ name, output: approved.outputText, evidence: privateEvidenceText(source.sourceText, approved.decisionText) });
  }

  const graph = createResearchProjectFile({
    ...createGraphWorkspace(), projectId: 'synthetic-graph', title: 'Árvíz és folyó',
    nodes: [{ ...newGraphNode('synthetic-place', 'place'), label: 'Őrmező', notes: 'WITHHELD' }],
  }, at);
  graph.resources[0].resourceId = 'synthetic-resource';
  await add('metadata', graphMetadataPublicationSource(graph), { kind: 'metadata', fields: ['title'] });
  await add('graph', graphPublicationSource(graph), { kind: 'graph',
    nodes: [{ id: 'synthetic-place', includeLabel: true }], edges: [] });

  const study = example('space', 'synthetic-case', 'WITHHELD');
  const mechanics = createMechanicsProject({ selected: study.id, cases: [study] }, 'synthetic-mechanics', 'WITHHELD', at);
  const columns = ['column-1', 'column-2'];
  await add('mechanics', mechanicsPublicationSource(mechanics), { kind: 'result-table', columns, rows: ['row-1'] });

  const recorded = JSON.stringify({ createdAt: at });
  const cells = [['Place', 'X', 'Y', 'Notes'], ['A', '1,25', '3', 'WITHHELD'], ['B', '002.00', '4', 'WITHHELD']];
  const rows = ['row-1', 'row-2'];
  await add('table', codePublicationSource({ kind: 'table', headerRows: 1, cells }, 'synthetic-run', recorded),
    { kind: 'result-table', columns, rows });
  for (const chartType of ['line', 'scatter', 'pie', 'donut'] as const) {
    await add(chartType, codePublicationSource({ kind: 'chart', chartType, cells }, 'synthetic-run', recorded),
      { kind: 'result-table', columns: chartType === 'scatter' ? [...columns, 'column-3'] : columns, rows });
  }
  return pairs;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(await syntheticPublicationPairs(), null, 2) + '\n');
