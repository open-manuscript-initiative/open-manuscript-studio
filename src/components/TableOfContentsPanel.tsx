import { getCatalogSurface } from '../i18n/catalogSurface';
import { ListTree } from 'lucide-react';
import { useMemo } from 'react';

import { useStudioStore } from '../app/useStudioStore';
import { findRenderedSectionElement } from '../editor/renderedManuscriptNavigation';
import { useTranslation } from '../i18n';
import { buildTableOfContentsEntries } from '../model/tableOfContents';

const labels: Record<string, {
  title: string;
  description: string;
  empty: string;
  imported: string;
  levels: string;
}> = {
  en: {
    title: 'Table of contents',
    description: 'Shared table of contents generated from every study in the volume.',
    empty: 'This manuscript does not contain a semantic table of contents.',
    imported: 'Recognized Word TOC field',
    levels: 'Heading levels',
  },
  hu: {
    title: 'Tartalomjegyzék',
    description: 'A kötet minden tanulmányából automatikusan frissülő közös tartalomjegyzék.',
    empty: 'A kézirat nem tartalmaz szemantikus tartalomjegyzéket.',
    imported: 'Felismert Word TOC mező',
    levels: 'Címsorszintek',
  },
  de: {
    title: 'Inhaltsverzeichnis',
    description: 'Gemeinsames, automatisch aktualisiertes Inhaltsverzeichnis aller Bandbeiträge.',
    empty: 'Dieses Manuskript enthält kein semantisches Inhaltsverzeichnis.',
    imported: 'Erkanntes Word-TOC-Feld',
    levels: 'Überschriftenebenen',
  },
};

interface TableOfContentsPanelProps {
  onNavigate?: () => void;
}

export function TableOfContentsPanel({ onNavigate }: TableOfContentsPanelProps) {
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'tableOfContentsPanelLabels') ?? labels[locale] ?? labels.en;
  const manuscript = useStudioStore((state) => state.manuscript);
  const selectSection = useStudioStore((state) => state.selectSection);
  const toc = manuscript.tableOfContents;
  const entries = useMemo(
    () => (toc ? buildTableOfContentsEntries(manuscript.sections, toc) : []),
    [manuscript.sections, toc],
  );

  if (!toc) {
    return (
      <section className="studio-menu-view">
        <div className="studio-menu-view-header"><div><h3><ListTree size={18} aria-hidden="true" />{copy.title}</h3><p>{copy.description}</p></div></div>
        <div className="omi-notes-empty"><ListTree size={22} aria-hidden="true" /><p>{copy.empty}</p></div>
      </section>
    );
  }

  function navigate(sectionId: string): void {
    selectSection(sectionId);
    onNavigate?.();
    document.querySelector<HTMLButtonElement>('[data-home-navigation="true"]')?.click();
    window.setTimeout(() => {
      const target = findRenderedSectionElement(sectionId);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target
        ?.closest<HTMLElement>('[contenteditable="true"]')
        ?.focus({ preventScroll: true });
    }, 120);
  }

  return (
    <section className="studio-menu-view">
      <div className="studio-menu-view-header">
        <div><h3><ListTree size={18} aria-hidden="true" />{toc.title || copy.title}</h3><p>{copy.description}</p></div>
        <span className="omi-notes-count">{entries.length}</span>
      </div>
      {toc.source?.format === 'docx-toc' ? (
        <div className="studio-tool-card"><div><strong>{copy.imported}</strong><p>{copy.levels}: {toc.minLevel}–{toc.maxLevel}</p></div></div>
      ) : null}
      <div className="omi-notes-list" aria-label={copy.title}>
        {entries.map((entry) => (
          <button
            key={entry.sectionId}
            type="button"
            className="studio-menu-secondary-action"
            style={{ paddingInlineStart: `${0.75 + (entry.level - toc.minLevel) * 1.1}rem` }}
            onClick={() => navigate(entry.sectionId)}
          >
            <span>{entry.title}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
