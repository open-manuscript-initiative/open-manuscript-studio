import { translateCatalog } from '../i18n/translate';
import { useId, useLayoutEffect, useState, type CSSProperties } from 'react';
import { TextSelection } from '@tiptap/pm/state';
import type { OmiSection } from '../types/omi';
import {
  DEFAULT_SECTION_COLUMN_GAP_MM,
  DEFAULT_TAB_INTERVAL_MM,
  normalizeColumnCount,
  normalizeTabStops,
} from '../model/sectionLayout';
import type {
  SharedStudyConfiguration,
  SharedStudyOwner,
  SharedStudySurface,
} from '../workspace/sharedStudySurface';
import { SharedStudyProjectionSlot } from './SharedStudyProjectionSlot';

function selectedSection(owner: SharedStudyOwner) {
  const { $anchor, $head } = owner.editor.state.selection;
  const a = $anchor.depth ? $anchor.node(1).attrs.omiSectionId : undefined;
  const b = $head.depth ? $head.node(1).attrs.omiSectionId : undefined;
  return typeof a === 'string' && a === b ? a : '';
}

/** The projection keeps one editable document. A focused section can use its
 * own multicolumn flow, while the continuous view permits native range edits. */
export function SharedHtmlSectionProjection({
  owner,
  configuration,
  surface,
  sections,
  locale,
}: {
  owner: SharedStudyOwner;
  configuration: SharedStudyConfiguration;
  surface: SharedStudySurface;
  sections: readonly OmiSection[];
  locale: string;
}) {
  const hostId = useId();
  const [selected, setSelected] = useState(() => selectedSection(owner));
  const section = sections.find((item) => item.id === selected);
  const scope = '#' + CSS.escape(hostId) + ' .omi-continuous-tiptap-editor > ';
  const sectionSelector = section && '[data-section-id="' + CSS.escape(section.id) + '"]';
  const columns = normalizeColumnCount(section?.layout?.columns);
  const layoutStyle = {
    '--omi-section-columns': columns,
    '--omi-section-column-gap': (section?.layout?.columnGapMm ?? DEFAULT_SECTION_COLUMN_GAP_MM) + 'mm',
    '--omi-section-tab-size':
      (normalizeTabStops(section?.layout?.tabStopsMm)[0] ?? DEFAULT_TAB_INTERVAL_MM) + 'mm',
  } as CSSProperties;
  useLayoutEffect(() => {
    if (!selected) return;
    const sync = () => {
      const current = selectedSection(owner);
      if (current !== selected) setSelected(current);
    };
    owner.editor.on('selectionUpdate', sync);
    return () => {
      owner.editor.off('selectionUpdate', sync);
    };
  }, [owner, selected]);
  function select(id: string) {
    if (id) {
      let start: number | undefined;
      owner.editor.state.doc.forEach((node, offset) => {
        if (start === undefined && node.attrs.omiSectionId === id) start = offset;
      });
      if (start === undefined) return;
      const state = owner.editor.state;
      owner.editor.view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(start))));
    }
    setSelected(id);
  }
  const label = translateCatalog(locale, "/interface/uiLabels/sharedHtmlSectionProjection.html-section-4f203fb");
  const all =
    translateCatalog(locale, "/interface/uiLabels/sharedHtmlSectionProjection.all-sections-in-one-column-8e45b39");
  return (
    <section
      id={hostId}
      className="publication-html-section-editor"
      data-publication-section-id={section?.id}
      data-publication-columns={columns}
      data-continuous-html-sections
      style={layoutStyle}
    >
      <label>
        {label}{' '}
        <select value={section?.id ?? ''} onChange={(event) => select(event.target.value)}>
          <option value="">{all}</option>
          {sections.map((s, i) => (
            <option key={s.id} value={s.id}>
              {s.title || String(i + 1)}
            </option>
          ))}
        </select>
      </label>
      {sectionSelector && (
        <style>
          {scope + ':not(' + sectionSelector + '):not(:has(> ' + sectionSelector + ')){display:none}'}
        </style>
      )}
      <SharedStudyProjectionSlot surface={surface} owner={owner} configuration={configuration} />
    </section>
  );
}
