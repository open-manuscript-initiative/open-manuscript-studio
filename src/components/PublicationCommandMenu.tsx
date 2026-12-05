import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from '../i18n';
import { publicationCommandCategories, executePublicationCommand, type PublicationCommandCategory, type PublicationCommandRegistry } from './publicationCommands';

import { publicationShortcutLabel, publicationShortcutAria, type PublicationShortcuts, type PublicationShortcutId } from './publicationShortcuts';

const labels: Record<string, readonly string[]> = {
  en: ['Publication commands', 'Document', 'Layout', 'Typography', 'Objects', 'Tables', 'Publishing', 'View', 'Workspace', 'Integrations'],
  hu: ['Kiadványszerkesztési parancsok', 'Dokumentum', 'Tördelés', 'Tipográfia', 'Objektumok', 'Táblázat', 'Publikálás', 'Nézet', 'Munkaterület', 'Integrációk'],
  de: ['Publikationsbefehle', 'Dokument', 'Satz', 'Typografie', 'Objekte', 'Tabellen', 'Publizieren', 'Ansicht', 'Arbeitsbereich', 'Integrationen'],
};

export function PublicationCommandMenu({ registry, shortcuts }: { registry: PublicationCommandRegistry; shortcuts: PublicationShortcuts }) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const [open, setOpen] = useState<PublicationCommandCategory | null>(null);
  const root = useRef<HTMLElement>(null);
  const buttons = useRef<Partial<Record<PublicationCommandCategory, HTMLButtonElement | null>>>({});
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <nav ref={root} className="publication-command-menu" aria-label={copy[0]} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      buttons.current[open]?.focus();
      setOpen(null);
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
  }}>
    {publicationCommandCategories.map((category, index) => {
      const commands = Object.values(registry).filter(command => command.category === category);
      return <div key={category} className="publication-command-group">
        <button type="button" className="publication-command-category" ref={element => { buttons.current[category] = element; }}
          aria-label={copy[0] + ': ' + copy[index + 1]} aria-expanded={open === category}
          onClick={() => setOpen(current => current === category ? null : category)}>
          {copy[index + 1]}<ChevronDown size={12} aria-hidden="true" />
        </button>
        {open === category ? <div className="publication-command-list">
          {commands.map(command => { const shortcut = shortcuts[command.id as PublicationShortcutId]; return <button key={command.id} type="button" disabled={!command.enabled}
            data-publication-command={command.id} aria-pressed={command.active} aria-keyshortcuts={shortcut ? publicationShortcutAria(shortcut) : undefined}
            onClick={() => {
              if (executePublicationCommand(registry, command.id)) {
                buttons.current[category]?.focus();
                setOpen(null);
              }
            }}><span>{command.label}</span>{shortcut ? <kbd>{publicationShortcutLabel(shortcut)}</kbd> : null}</button>; })}
        </div> : null}
      </div>;
    })}
  </nav>;
}
