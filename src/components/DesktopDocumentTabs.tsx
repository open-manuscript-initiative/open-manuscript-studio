import { FileText, X } from 'lucide-react';

import { useState } from 'react';
import { DocumentCloseDialog } from './DocumentCloseDialog';
import { useTranslation } from '../i18n';

export type DesktopDocumentTabId = string;

export interface DesktopDocumentTabItem {
  id: DesktopDocumentTabId;
  manuscriptId: string;
  title: string;
}

interface DesktopDocumentTabsProps {
  tabs: DesktopDocumentTabItem[];
  activeTabId: DesktopDocumentTabId;
  onActivate: (tabId: DesktopDocumentTabId) => void;
  onClose: (tabId: DesktopDocumentTabId) => Promise<void>;
}

export function DesktopDocumentTabs({
  tabs,
  activeTabId,
  onActivate,
  onClose,
}: DesktopDocumentTabsProps) {
  const { t } = useTranslation();
  const closeLabel = t('common.close');
  const [closing, setClosing] = useState<string | null>(null);
  const target = tabs.find(tab => tab.id === closing);

  return (
    <nav className="desktop-document-tabs" aria-label={t('navigation.documents')}>
      <div className="desktop-document-tabs__track" role="tablist">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`desktop-document-tab${active ? ' desktop-document-tab--active' : ''}`}
              role="presentation"
            >
              <button
                type="button"
                className="desktop-document-tab__main"
                role="tab"
                aria-selected={active}
                title={tab.title}
                onClick={() => onActivate(tab.id)}
              >
                <FileText size={15} aria-hidden="true" />
                <span>{tab.title}</span>
              </button>
              <button
                type="button"
                className="desktop-document-tab__close"
                aria-label={`${closeLabel}: ${tab.title}`}
                title={closeLabel}
                onClick={() => setClosing(tab.id)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {target && <DocumentCloseDialog key={target.id} tab={target}
        activate={() => onActivate(target.id)}
        cancel={() => setClosing(null)}
        close={async () => { await onClose(target.id); setClosing(null); }} />}
    </nav>
  );
}
