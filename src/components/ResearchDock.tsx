import { translateCatalog } from '../i18n/translate';
import { Boxes, X } from 'lucide-react';
import { Component, lazy, Suspense, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { getModuleShellCopy } from '../modules/moduleShellTranslations';
import { getResearchModuleCopyByLocale } from '../modules/moduleTranslationCatalog';
import { normalizeModuleLocale } from '../modules/moduleLocale';
import { workspaceRegions } from '../workspace/regions';
import '../styles/research-dock.css';

const LazyModuleManagerPanel = lazy(() => import('../modules/ModuleManagerPanel').then(module => ({ default: module.ModuleManagerPanel })));

class ResearchDockBoundary extends Component<{ locale: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const copy = getResearchModuleCopyByLocale('module-manager-panel/errorCopy')[normalizeModuleLocale(this.props.locale)];
    return <p role="alert">{copy.message}</p>;
  }
}

export function ResearchDock({ selectedModuleId, onSelectModule, onClose, dockSettings, moduleOrder, onModuleOrderChange, hiddenModuleIds, onHiddenModuleIdsChange }: {
  selectedModuleId: string | null; onSelectModule: (id: string) => void; onClose: () => void;
  dockSettings?: ReactNode; moduleOrder?: string[]; onModuleOrderChange?: (order: string[]) => void;
  hiddenModuleIds?: string[]; onHiddenModuleIdsChange?: (ids: string[]) => void;
}) {
  const { locale, t } = useTranslation();
  const copy = getModuleShellCopy(locale);
  const close = translateCatalog(locale, "/interface/uiLabels/researchDock.close-research-dock-e71e554");
  return <aside id="omi-research-dock" className="omi-research-dock" data-studio-workspace-region={workspaceRegions.dock} aria-label={copy.navigation}>
    <header><h2><Boxes size={17} aria-hidden="true" />{copy.navigation}</h2>
      <button type="button" aria-label={close} title={close} onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </header>
    {dockSettings}
    <div className="omi-research-dock-content">
      <ResearchDockBoundary locale={locale}>
        <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
          <LazyModuleManagerPanel presentation="dock" selectedModuleId={selectedModuleId} onSelectModule={onSelectModule}
            moduleOrder={moduleOrder} onModuleOrderChange={onModuleOrderChange}
            hiddenModuleIds={hiddenModuleIds} onHiddenModuleIdsChange={onHiddenModuleIdsChange} />
        </Suspense>
      </ResearchDockBoundary>
    </div>
  </aside>;
}
