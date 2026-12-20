import { translateCatalog } from '../i18n/translate';
import { genealogyModule, relationshipNetworkModule } from './genealogy/index';
import { sortModulesForLocale } from './moduleOrdering';
import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { readWorkspacePreferences, saveWorkspacePreferences } from '../workspace/preferences';
import { resolveResearchDockModules, moveResearchDockModule } from '../workspace/researchDock';

import { useTranslation } from '../i18n';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { getServerModulePolicy, saveServerModulePreferences } from './api';
import { corpusLinguisticsModule, criticalTextEditionModule, literaryStudiesModule, culturalHeritageModule, historyArchivesModule, legalSourcesModule, musicologyModule, researchReproducibilityModule, religiousTextsModule, socialResearchMethodsModule, spatialResearchModule, archaeologyModule, experimentalLaboratoryModule, statisticalAnalysisModule, studioModules } from './catalog';
import { getModuleShellCopy } from './moduleShellTranslations';
import { getResearchModuleCopyByLocale } from './moduleTranslationCatalog';
import { normalizeModuleLocale } from './moduleLocale';
import {
  readStudioModulePreferences,
  writeStudioModulePreferences,
} from './preferences';
import {
  resolveStudioModuleActivationState,
  type StudioModuleId,
  type StudioWorkspaceModulePreferences,
} from './types';
import { getDisciplineWorkspaceStorageKey } from './disciplineWorkspace';
import './moduleShell.css';

const PalaeographyPanel = lazy(() => import('./palaeography/PalaeographyPanel').then(module => ({ default: module.PalaeographyPanel })));
const GenealogyNetworkPanel = lazy(() => import('./genealogy/GenealogyNetworkPanel').then(module => ({ default: module.GenealogyNetworkPanel })));
const HealthResearchPanel = lazy(() => import('./health-research/HealthResearchPanel').then(module => ({ default: module.HealthResearchPanel })));
const ResearchDatabasePanel = lazy(() => import('./research-databases/ResearchDatabasePanel').then(module => ({ default: module.ResearchDatabasePanel })));
const MathematicsPanel = lazy(() => import('./mathematics/MathematicsPanel').then(module => ({ default: module.MathematicsPanel })));
const HistoryArchivesSourcesPanel = lazy(() => import('./history-archives/HistoryArchivesSourcesPanel').then(module => ({ default: module.HistoryArchivesSourcesPanel })));
const ReligiousTextsPanel = lazy(() => import('./religious-texts/ReligiousTextsPanel').then(module => ({ default: module.ReligiousTextsPanel })));
const CriticalTextEditionPanel = lazy(() => import('./critical-text-edition/CriticalTextEditionPanel').then(module => ({ default: module.CriticalTextEditionPanel })));
const LiteraryStudiesPanel = lazy(() => import('./literary-studies/LiteraryStudiesPanel').then(module => ({ default: module.LiteraryStudiesPanel })));
const TranskribusPanel = lazy(() => import('./transkribus/TranskribusPanel').then(module => ({ default: module.TranskribusPanel })));
const CorpusLinguisticsPanel = lazy(() => import('./corpus-linguistics/CorpusLinguisticsPanel').then(module => ({ default: module.CorpusLinguisticsPanel })));
const MusicologyPanel = lazy(() => import('./musicology/MusicologyPanel').then(module => ({ default: module.MusicologyPanel })));
const SocialResearchMethodsPanel = lazy(() => import('./social-research-methods/SocialResearchMethodsPanel').then(module => ({ default: module.SocialResearchMethodsPanel })));
const LegalSourcesPanel = lazy(() => import('./legal-sources/LegalSourcesPanel').then(module => ({ default: module.LegalSourcesPanel })));
const ResearchReproducibilityPanel = lazy(() => import('./research-reproducibility/ResearchReproducibilityPanel').then(module => ({ default: module.ResearchReproducibilityPanel })));
const MechanicsPanel = lazy(() => import('./mechanics/MechanicsPanel').then(module => ({ default: module.MechanicsPanel })));
const SpatialResearchPanel = lazy(() => import('./spatial-research/SpatialResearchPanel').then(module => ({ default: module.SpatialResearchPanel })));
const ArchaeologyPanel = lazy(() => import('./archaeology/ArchaeologyPanel').then(module => ({ default: module.ArchaeologyPanel })));
const ExperimentalLaboratoryPanel = lazy(() => import('./experimental-laboratory/ExperimentalLaboratoryPanel').then(module => ({ default: module.ExperimentalLaboratoryPanel })));
const StatisticalAnalysisPanel = lazy(() => import('./statistical-analysis/StatisticalAnalysisPanel').then(module => ({ default: module.StatisticalAnalysisPanel })));

interface ModuleManagerPanelProps {
  workspaceId?: string;
  presentation?: 'page' | 'dock';
  selectedModuleId?: StudioModuleId | null;
  onSelectModule?: (id: StudioModuleId) => void;
  moduleOrder?: StudioModuleId[];
  onModuleOrderChange?: (order: StudioModuleId[]) => void;
  hiddenModuleIds?: StudioModuleId[];
  onHiddenModuleIdsChange?: (ids: StudioModuleId[]) => void;
}

export function ModuleManagerPanel({ workspaceId = 'default', ...props }: ModuleManagerPanelProps) {
  const user = useAuthStore(getCurrentUser);
  const userId = String(user?.id ?? 'anonymous');
  // Do not display a previous account's policy or workspace while fetching.
  return <ModuleManagerContent key={userId + ':' + workspaceId} userId={userId} workspaceId={workspaceId} {...props} />;
}

function ModuleManagerContent({
  userId, workspaceId, presentation = 'page', selectedModuleId, onSelectModule, moduleOrder, onModuleOrderChange, hiddenModuleIds, onHiddenModuleIdsChange,
}: ModuleManagerPanelProps & { userId: string; workspaceId: string }) {
  const { locale, t } = useTranslation();
  const dock = presentation === 'dock';
  const [dockOrder, setDockOrder] = useState(() => dock ? readWorkspacePreferences(userId).modes.manuscript.researchModuleOrder : []);
  const copy = getModuleShellCopy(locale);
  const modules = sortModulesForLocale(studioModules.list(), locale);
  const [preferences, setPreferences] = useState<StudioWorkspaceModulePreferences>(
    () => readStudioModulePreferences(userId, workspaceId),
  );
  const [installationPolicy, setInstallationPolicy] = useState({ revision: 0, enabledModuleIds: [] as StudioModuleId[] });
  const [policyError, setPolicyError] = useState(false);
  const [policyLoaded, setPolicyLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPolicyError(false);
    setPolicyLoaded(false);
    setInstallationPolicy({ revision: 0, enabledModuleIds: [] });
    const legacy = readStudioModulePreferences(userId, workspaceId);
    void getServerModulePolicy(workspaceId).then(async (serverPolicy) => {
      if (cancelled) return;
      if (dock) {
        // The dock is read-only with respect to server policy. No legacy
        // migration or activation writes from opening a view.
        if (serverPolicy.workspaceId !== workspaceId || !Array.isArray(serverPolicy.enabledModuleIds)
          || !Array.isArray(serverPolicy.activeModuleIds)) throw new Error('Invalid module policy');
        setInstallationPolicy({ revision: serverPolicy.revision, enabledModuleIds: serverPolicy.enabledModuleIds });
        setPreferences({ workspaceId, activeModuleIds: serverPolicy.activeModuleIds });
        setPolicyLoaded(true);
        return;
      }
      const archaeologyEnabled = serverPolicy.enabledModuleIds.includes(archaeologyModule.id);
      const mergeLegacyHeritageSelection = (ids: readonly StudioModuleId[]) => archaeologyEnabled && ids.includes(culturalHeritageModule.id)
        ? [...new Set([...ids.filter((id) => id !== culturalHeritageModule.id), archaeologyModule.id])]
        : [...ids];
      let activeModuleIds = mergeLegacyHeritageSelection(serverPolicy.activeModuleIds);
      if (serverPolicy.revision === 0 && legacy.activeModuleIds.length > 0) {
        activeModuleIds = mergeLegacyHeritageSelection(legacy.activeModuleIds)
          .filter((id) => serverPolicy.enabledModuleIds.includes(id));
      }
      const preferencesChanged = activeModuleIds.length !== serverPolicy.activeModuleIds.length
        || activeModuleIds.some((id) => !serverPolicy.activeModuleIds.includes(id));
      if (preferencesChanged || (serverPolicy.revision === 0 && legacy.activeModuleIds.length > 0)) {
        const migrated = await saveServerModulePreferences({
          workspaceId,
          revision: serverPolicy.revision,
          activeModuleIds,
        });
        activeModuleIds = migrated.activeModuleIds;
        serverPolicy.revision = migrated.revision;
      }
      if (cancelled) return;
      setInstallationPolicy({ revision: serverPolicy.revision, enabledModuleIds: serverPolicy.enabledModuleIds });
      const next = { workspaceId, activeModuleIds };
      setPreferences(next);
      writeStudioModulePreferences(userId, next);
      setPolicyError(false);
      setPolicyLoaded(true);
    }).catch(() => {
      if (!cancelled) { setPolicyError(true); setPolicyLoaded(true); }
    });
    return () => { cancelled = true; };
  }, [userId, workspaceId, dock]);

  const activeModules = modules.filter((manifest) =>
    resolveStudioModuleActivationState(
      manifest.id,
      installationPolicy,
      preferences,
    ) === 'active',
  );

  const eligibleDockModules = dock && policyLoaded && !policyError
    ? resolveResearchDockModules(modules, installationPolicy, preferences, moduleOrder ?? dockOrder) : [];
  const dockModules = eligibleDockModules.filter(module => !hiddenModuleIds?.includes(module.id));
  const selected = dockModules.find(module => module.id === selectedModuleId) ?? dockModules[0];
  const visibleModules = dock ? dockModules.filter(module => module.id === selected?.id) : activeModules;
  const selectedIndex = dockModules.findIndex(module => module.id === selected?.id);
  const moveLabel = locale === 'hu' ? ['Mozgatás felfelé', 'Mozgatás lefelé']
    : locale === 'de' ? ['Nach oben', 'Nach unten'] : ['Move up', 'Move down'];
  const move = (delta: -1 | 1) => {
    if (!selected) return;
    const visibleOrder = moveResearchDockModule(dockModules.map(module => module.id), selected.id, delta);
    // Keep hidden items in their relative slots when moving visible tools.
    let index = 0;
    const ids = eligibleDockModules.map(module => hiddenModuleIds?.includes(module.id) ? module.id : visibleOrder[index++]!);
    // Persist presentation order only; never send it as activation policy.
    if (onModuleOrderChange) onModuleOrderChange(ids);
    else {
      const next = readWorkspacePreferences(userId);
      next.modes.manuscript.researchModuleOrder = ids;
      saveWorkspacePreferences(userId, next);
      setDockOrder(ids);
    }
  };

  return (
    <section className={dock ? 'studio-module-manager studio-module-manager--dock' : 'studio-menu-view studio-module-manager'}>
      {!dock ? <div className="studio-menu-view-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{copy.description}</p>
        </div>
      </div> : null}
      {dock && !policyLoaded ? <p role="status">{t('common.loading')}</p> : null}
      {dock && onHiddenModuleIdsChange && eligibleDockModules.length > 0 ? <details className="omi-workspace-dock-settings">
        <summary>{translateCatalog(locale, "/interface/uiLabels/moduleManagerPanel.visible-research-modules-21b2580")}</summary>
        {eligibleDockModules.map(module => <label key={module.id} className="omi-workspace-panel-toggle">
          <input type="checkbox" checked={!hiddenModuleIds?.includes(module.id)}
            onChange={event => {
              const ids = (hiddenModuleIds ?? []).filter(id => id !== module.id);
              onHiddenModuleIdsChange(event.target.checked ? ids : [...ids, module.id]);
            }} />
          {copy.modules[module.id]?.title ?? module.titleKey}
        </label>)}
      </details> : null}
      {dock && selected ? <div className="omi-research-dock-picker">
        <label>{copy.navigation}
          <select value={selected.id} onChange={event => {
            if (dockModules.some(module => module.id === event.target.value)) onSelectModule?.(event.target.value);
          }}>
            {dockModules.map(module => <option key={module.id} value={module.id}>{copy.modules[module.id]?.title ?? module.titleKey}</option>)}
          </select>
        </label>
        <div>
          <button type="button" aria-label={moveLabel[0]} title={moveLabel[0]} disabled={selectedIndex <= 0} onClick={() => move(-1)}><ArrowUp size={16} aria-hidden="true" /></button>
          <button type="button" aria-label={moveLabel[1]} title={moveLabel[1]} disabled={selectedIndex < 0 || selectedIndex >= dockModules.length - 1} onClick={() => move(1)}><ArrowDown size={16} aria-hidden="true" /></button>
        </div>
      </div> : null}

      {visibleModules.length === 0 ? (
        !dock || (policyLoaded && !policyError) ? <div className="studio-module-empty">{dock && eligibleDockModules.length > 0
          ? (translateCatalog(locale, "/interface/uiLabels/moduleManagerPanel.all-active-modules-are-hidden-fffac56")) : copy.noActiveModules}</div> : null
      ) : visibleModules.flatMap((module) => {
        const details = copy.modules[module.id];
        return module.contributions
          .filter((contribution) => contribution.slot === 'research-navigation')
          .map((contribution) => (
            <section
              className="studio-module-workspace-shell"
              key={module.id + ':' + contribution.id}
              data-module-id={module.id}
              data-contribution-id={contribution.id}
            >
              <header>
                <h4>{details?.overview ?? details?.title ?? contribution.titleKey}</h4>
              </header>
              {details?.description && <p>{details.description}</p>}
              <ModuleWorkspaceErrorBoundary
                moduleTitle={details?.title ?? module.titleKey}
                locale={locale}
              >
                <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
                {module.id === genealogyModule.id || module.id === relationshipNetworkModule.id ? (
                  <GenealogyNetworkPanel key={userId + ':' + workspaceId + ':' + module.id} mode={module.id === genealogyModule.id ? 'tree' : 'network'} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, genealogyModule.id)} />
                ) : module.id === 'org.omi.psychology' || module.id === 'org.omi.medical-sciences' ? (
                  <HealthResearchPanel workspaceId={workspaceId} key={userId + ':' + workspaceId + ':' + module.id} discipline={module.id === 'org.omi.psychology' ? 'psychology' : 'medical-sciences'} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === 'org.omi.mechanics' ? (
                  <MechanicsPanel key={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === 'org.omi.mathematics' ? (
                  <MathematicsPanel locale={locale} />
                ) : module.id === historyArchivesModule.id ? (
                  <HistoryArchivesSourcesPanel
                    europeanaCopy={copy.europeana}
                    naraCopy={copy.nara}
                    locale={locale}
                    userId={userId}
                    workspaceId={workspaceId}
                  />
                ) : module.id === religiousTextsModule.id ? (
                  <ReligiousTextsPanel locale={locale} />
                ) : module.id === 'org.omi.palaeography' ? (
                  <PalaeographyPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === criticalTextEditionModule.id ? (
                  <><TranskribusPanel key={userId + ':' + workspaceId} locale={locale} userId={userId} workspaceId={workspaceId} /><CriticalTextEditionPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /><ResearchDatabasePanel moduleId="critical-text-edition" workspaceId={workspaceId} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /></>
                ) : module.id === literaryStudiesModule.id ? (
                  <LiteraryStudiesPanel key={userId + ':' + workspaceId} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === corpusLinguisticsModule.id ? (
                  <CorpusLinguisticsPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === musicologyModule.id ? (
                  <MusicologyPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === socialResearchMethodsModule.id ? (
                  <><SocialResearchMethodsPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /><ResearchDatabasePanel moduleId="social-research-methods" workspaceId={workspaceId} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /></>
                ) : module.id === legalSourcesModule.id ? (
                  <LegalSourcesPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === researchReproducibilityModule.id ? (
                  <ResearchReproducibilityPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === spatialResearchModule.id ? (
                  <SpatialResearchPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : module.id === archaeologyModule.id ? (
                  <ArchaeologyPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} heritageStorageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, culturalHeritageModule.id)} />
                ) : module.id === experimentalLaboratoryModule.id ? (
                  <><ExperimentalLaboratoryPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /><ResearchDatabasePanel moduleId="experimental-laboratory" workspaceId={workspaceId} locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} /></>
                ) : module.id === statisticalAnalysisModule.id ? (
                  <StatisticalAnalysisPanel locale={locale} storageKey={getDisciplineWorkspaceStorageKey(userId, workspaceId, module.id)} />
                ) : (
                  <div className="studio-module-empty-slot">{copy.noFeatures}</div>
                )}
                </Suspense>
              </ModuleWorkspaceErrorBoundary>
            </section>
          ));
      })}

      <p className="studio-module-storage-note" role={policyError ? 'alert' : undefined}>{policyError ? copy.policyError : copy.localPreferenceNote}</p>
    </section>
  );
}


interface ModuleWorkspaceErrorBoundaryProps {
  moduleTitle: string;
  locale: string;
  children: ReactNode;
}

interface ModuleWorkspaceErrorBoundaryState {
  failed: boolean;
}

/** Keeps a broken module from taking down the entire research-modules screen. */
class ModuleWorkspaceErrorBoundary extends Component<
  ModuleWorkspaceErrorBoundaryProps,
  ModuleWorkspaceErrorBoundaryState
> {
  state: ModuleWorkspaceErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ModuleWorkspaceErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`Research module "${this.props.moduleTitle}" failed to render.`, error, info);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;

    const language = normalizeModuleLocale(this.props.locale);
    const copy = getResearchModuleCopyByLocale('module-manager-panel/errorCopy')[language];

    return (
      <div className="studio-module-empty-slot" role="alert">
        <p>{this.props.moduleTitle}: {copy.message}</p>
        <button type="button" onClick={() => this.setState({ failed: false })}>
          {copy.retry}
        </button>
      </div>
    );
  }
}
