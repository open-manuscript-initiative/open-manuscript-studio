import type { OmiBibliographicRecord, OmiBlock, OmiSourceAttribution } from '../types/omi';
import type { ResearchExcerpt } from './researchModuleProjection';

export const MAX_RESEARCH_EXCERPT_LENGTH = 20000;

export interface ResearchExcerptContribution {
  blocks: OmiBlock[];
  bibliographicRecords: OmiBibliographicRecord[];
  sourceAttributions: OmiSourceAttribution[];
}

/** Project only the reviewed text and supplied source into ordinary editable OMI blocks.
 * A free-form source is a provisional bibliographic claim, not verified metadata. */
export function buildResearchExcerptContribution(
  excerpt: ResearchExcerpt,
  reviewedSource: string,
  sourceLabel: string,
  timestamp: string,
  newId: () => string = () => crypto.randomUUID(),
): ResearchExcerptContribution {
  const title = reviewedSource.trim();
  if (!excerpt.label.trim() || !excerpt.text.trim() || !title
    || excerpt.text.length > MAX_RESEARCH_EXCERPT_LENGTH) {
    throw new Error('A non-empty, bounded research excerpt and reviewed source are required.');
  }

  const record: OmiBibliographicRecord = {
    id: newId(), type: 'other', title, contributors: [], identifiers: [],
    status: 'provisional', createdAt: timestamp, modifiedAt: timestamp,
  };
  function paragraph(value: string, bold = false): OmiBlock {
    const node = {
      type: 'paragraph',
      ...(value ? { content: [{ type: 'text', text: value, ...(bold ? { marks: [{ type: 'bold' }] } : {}) }] } : {}),
    };
    return { id: newId(), type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [node] }) };
  }

  // A real heading would create a new manuscript section during continuous
  // editor projection. A bold label belongs to the selected insertion point.
  const excerptBlocks = [
    { text: excerpt.label, block: paragraph(excerpt.label, true) },
    ...excerpt.text.split(/\r?\n/).map(text => ({ text, block: paragraph(text) })),
  ];
  const source = paragraph(`${sourceLabel}: ${title}`);
  const sourceAttributions: OmiSourceAttribution[] = excerptBlocks
    .filter(({ text }) => text.trim())
    .map(({ block }) => ({
      id: newId(), sourceObjectId: block.id, targetBibliographicRecordId: record.id,
      predicate: 'prov:wasDerivedFrom', role: 'research-excerpt', assertionStatus: 'author-confirmed',
      createdAt: timestamp, modifiedAt: timestamp,
    }));

  return { blocks: [...excerptBlocks.map(({ block }) => block), source], bibliographicRecords: [record], sourceAttributions };
}
