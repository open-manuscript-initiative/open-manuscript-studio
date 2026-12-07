import type { JSONContent } from '@tiptap/core';
import { useId, useMemo, type CSSProperties } from 'react';

import { stageContinuousDocumentChange } from '../app/continuousDocumentActions';
import { useStudioStore } from '../app/useStudioStore';
import {
  buildContinuousManuscriptDocument,
  projectContinuousManuscriptDocument,
} from '../editor/continuousManuscriptDocument';
import {
  getParentSectionId,
  withParentSectionId,
} from '../model/sectionStructure';
import {
  DEFAULT_SECTION_COLUMN_GAP_MM,
  DEFAULT_TAB_INTERVAL_MM,
  normalizeColumnCount,
  normalizeTabStops,
} from '../model/sectionLayout';
import type { OmiSection } from '../types/omi';
import type { ProofingSelection } from '../model/proofing';
import { SharedStudyProjectionSlot } from './SharedStudyProjectionSlot';
import { useSharedStudySurface } from '../workspace/sharedStudySurfaceContext';
import type { SharedStudyConfiguration, SharedStudyOwner } from '../workspace/sharedStudySurface';
import { SharedHtmlSectionProjection } from './SharedHtmlSectionProjection';
import { BlockEditor } from './BlockEditor';

interface PublicationHtmlSectionsEditorProps {
  locale: string;
  documentOwner: SharedStudyOwner | null;
  sharedOwners: ReadonlyMap<string, SharedStudyOwner> | null;
  sharedConfiguration: SharedStudyConfiguration;
  sections: readonly OmiSection[];
  sectionNumbers: ReadonlyMap<string, string>;
  paragraphStyleNextById: ReadonlyMap<string, string>;
  defaultParagraphStyleId: string;
  manuscriptLanguage: string;
  editable?: boolean;
  onProofingSelection?: (selection: ProofingSelection | null) => void;
}

export function PublicationHtmlSectionsEditor({
  locale, documentOwner, sharedOwners, sharedConfiguration,
  sections,
  sectionNumbers,
  paragraphStyleNextById,
  defaultParagraphStyleId,
  manuscriptLanguage,
  editable = true,
  onProofingSelection,
}: PublicationHtmlSectionsEditorProps) {
  const surface = useSharedStudySurface();
  const hostId = useId();
  const continuous = Boolean(documentOwner && surface && sections.length > 1
    && sections.every(section => normalizeColumnCount(section.layout?.columns) === 1));
  const sectionCss = useMemo(() => {
    if (!continuous) return '';
    const root = '#' + CSS.escape(hostId) + ' .omi-continuous-tiptap-editor > ';
    return sections.map((section, index) => {
      const block = '[data-section-id="' + CSS.escape(section.id) + '"]';
      const tab = normalizeTabStops(section.layout?.tabStopsMm)[0] ?? DEFAULT_TAB_INTERVAL_MM;
      return root + block + '{--omi-section-tab-size:' + tab + 'mm;tab-size:' + tab + 'mm}' +
        (index ? root + ':not(' + block + ') + ' + block + '{border-top:1px solid rgba(148,163,184,.24);padding-top:.2rem;margin-top:1.35rem}' : '');
    }).join('\n');
  }, [continuous, hostId, sections]);
  const documents = useMemo(() => {
    if (continuous || (surface && (sharedOwners || (documentOwner && sections.length > 1)))) return null;
    const document = buildContinuousManuscriptDocument(
      sections,
      sectionNumbers,
      paragraphStyleNextById,
      defaultParagraphStyleId,
    );
    const bySection = new Map<string, JSONContent[]>();
    for (const node of document.content ?? []) {
      const id = stringAttribute(node.attrs?.omiSectionId);
      const content = bySection.get(id);
      if (content) content.push(node);
      else bySection.set(id, [node]);
    }
    return bySection;
  }, [continuous, documentOwner, defaultParagraphStyleId, paragraphStyleNextById, sectionNumbers, sections, sharedOwners, surface]);

  if (continuous && surface && documentOwner) {
    return <div id={hostId} className="publication-html-section-editor" data-continuous-html-sections>
      <style>{sectionCss}</style>
      <SharedStudyProjectionSlot surface={surface} owner={documentOwner} configuration={sharedConfiguration} />
    </div>;
  }
  if (documentOwner && surface && sections.length > 1) {
    return <SharedHtmlSectionProjection owner={documentOwner} configuration={sharedConfiguration}
      surface={surface} sections={sections} locale={locale}/>;
  }
  return (
    <div className="publication-html-sections-editor">
      {sections.map((section) => {
        const columns = normalizeColumnCount(section.layout?.columns);
        const columnGapMm = section.layout?.columnGapMm
          ?? DEFAULT_SECTION_COLUMN_GAP_MM;
        const tabIntervalMm = section.layout?.tabStopsMm?.[0]
          ?? DEFAULT_TAB_INTERVAL_MM;
        const owner = sharedOwners?.get(section.id);
        const sectionDocument = documents && {
          type: 'doc', content: documents.get(section.id) ?? [{ type: 'paragraph', attrs: { omiSectionId: section.id } }],
        };
        const layoutStyle = {
          '--omi-section-columns': String(columns),
          '--omi-section-column-gap': `${columnGapMm}mm`,
          '--omi-section-tab-size': `${tabIntervalMm}mm`,
        } as CSSProperties;

        return (
          <section
            className="publication-html-section-editor"
            data-publication-section-id={section.id}
            data-publication-columns={columns}
            style={layoutStyle}
            key={section.id}
          >
            {surface && owner
              ? <SharedStudyProjectionSlot surface={surface} owner={owner} configuration={sharedConfiguration} />
              : <BlockEditor
              blockId={`omi-publication-html-section-${section.id}`}
              blockType="manuscript"
              editable={editable}
              content={JSON.stringify(sectionDocument)}
              onUpdate={(_documentId, content) => updateSection(section.id, content)}
              manuscriptLanguage={manuscriptLanguage}
              className="publication-layout-section-editor"
              continuous
              proofingMode="editor"
              onProofingSelection={onProofingSelection}
              reportProofingSelectionOnlyWhenFocused
            />}
          </section>
        );
      })}
    </div>
  );
}

function updateSection(sectionId: string, content: string): void {
  let parsed: JSONContent;
  try {
    parsed = JSON.parse(content) as JSONContent;
  } catch {
    return;
  }

  const currentSections = useStudioStore.getState().manuscript.sections;
  const sectionIndex = currentSections.findIndex(
    (section) => section.id === sectionId,
  );
  const previousSection = currentSections[sectionIndex];
  if (sectionIndex < 0 || !previousSection) return;

  const projected = projectContinuousManuscriptDocument(
    parsed,
    [previousSection],
  );
  if (!projected.length) return;

  const previousParent = getParentSectionId(previousSection);
  const firstProjected = projected[0];
  if (!firstProjected) return;

  const replacement = [
    withParentSectionId(
      {
        ...firstProjected,
        layout: previousSection.layout,
      },
      previousParent,
    ),
    ...projected.slice(1),
  ];
  const nextSections = [...currentSections];
  nextSections.splice(sectionIndex, 1, ...replacement);
  stageContinuousDocumentChange(nextSections);
}

function stringAttribute(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
