import { getCatalogSurface } from './catalogSurface';
import { translateCatalog, type AppTranslationKey } from './translate';
import type { SupportedLocale } from './types';
import { getStudioMenuSupplementalCopy } from './studioMenuSupplementalTranslations';
import { getHeaderSupplementalCopy } from './headerSupplementalTranslations';
import { getPublicationProfileCopy } from './publicationProfile';
import { getLocalizedHelpCopy } from './helpResolver';
import { getStudioFeedbackCopy } from './studioFeedbackTranslations';
import { getGooglePlayFeedbackCopy } from './googlePlayFeedbackTranslations';
import { getModuleShellCopy } from '../modules/moduleShellTranslations';
import type { LegacyMenuRoute, WorkspaceMenuCategory } from '../workspace/registry';

const menuLabels = {
  en: { title: 'Workspace commands', categories: { file: 'File', edit: 'Edit', document: 'Document', insert: 'Insert', format: 'Format', layout: 'Layout', objects: 'Objects', research: 'Research', proofreading: 'Proofreading', publishing: 'Publishing', integrations: 'Integrations', view: 'View', workspace: 'Workspace', help: 'Help' } },
  hu: { title: 'Munkaterületi parancsok', categories: { file: 'Fájl', edit: 'Szerkesztés', document: 'Dokumentum', insert: 'Beszúrás', format: 'Formázás', layout: 'Tördelés', objects: 'Objektumok', research: 'Kutatás', proofreading: 'Korrektúra', publishing: 'Publikálás', integrations: 'Integrációk', view: 'Nézet', workspace: 'Munkaterület', help: 'Súgó' } },
  de: { title: 'Arbeitsbereichsbefehle', categories: { file: 'Datei', edit: 'Bearbeiten', document: 'Dokument', insert: 'Einfügen', format: 'Format', layout: 'Satz', objects: 'Objekte', research: 'Forschung', proofreading: 'Korrektur', publishing: 'Publizieren', integrations: 'Integrationen', view: 'Ansicht', workspace: 'Arbeitsbereich', help: 'Hilfe' } },
} satisfies Record<string, { title: string; categories: Record<WorkspaceMenuCategory, string> }>;

export function getWorkspaceMenuLabels(locale: string) {
  return getCatalogSurface(locale, 'interface', 'workspaceMenuLabels') ?? (
    menuLabels[locale as keyof typeof menuLabels] ?? menuLabels.en
  );
}

export function getAgentsLabel(locale: string): string { return ({ de: 'OMI Agents', en: 'OMI Agents', hu: 'OMI Agents' } as Record<string, string>)[locale] ?? 'OMI Agents'; }
export function getListsLabel(locale: string): string {
  return getCatalogSurface(locale, 'interface', 'listsLabel') ?? (
    ({ de: 'Verzeichnisse', en: 'Lists', hu: 'Jegyzékek' } as Record<string, string>)[locale] ?? 'Lists'
  );
}
export function getIntegrationsLabel(locale: string): string {
  const localized = getCatalogSurface(locale, 'interface', 'integrationsLabel');
  if (localized) return localized;

  const labels: Record<string, string> = { bg: 'Интеграции', cs: 'Integrace', da: 'Integrationer', de: 'Integrationen', el: 'Ενσωματώσεις', en: 'Integrations', es: 'Integraciones', et: 'Integratsioonid', fi: 'Integraatiot', fr: 'Intégrations', ga: 'Comhtháthuithe', hr: 'Integracije', hu: 'Integrációk', it: 'Integrazioni', lt: 'Integracijos', lv: 'Integrācijas', mt: 'Integrazzjonijiet', nl: 'Integraties', pl: 'Integracje', pt: 'Integrações', ro: 'Integrări', sk: 'Integrácie', sl: 'Integracije', sv: 'Integrationer' };
  return labels[locale] ?? labels.en;
}

export function getLegacyRouteLabels(locale: SupportedLocale, t: (key: AppTranslationKey) => string): Record<LegacyMenuRoute, string> {
  const supplemental = getStudioMenuSupplementalCopy(locale);
  return {
    document: t('studio.navigation.document'), manuscript: t('studio.navigation.manuscript'),
    contributors: t('studio.navigation.contributors'), translations: translateCatalog(locale, '/translationModel/title'),
    notes: t('studio.navigation.notes'), references: t('studio.navigation.references'),
    history: t('studio.navigation.history'), validation: translateCatalog(locale, '/uncataloguedUi/validationModel/title'),
    'editorial-workflow': supplemental.editorialWorkspace, assignments: supplemental.assignments, signatures: supplemental.signatures,
    'publication-editor': supplemental.publicationEditor, publication: getPublicationProfileCopy(locale).navigation,
    tools: supplemental.tools, settings: t('studio.navigation.settings'),
    account: getHeaderSupplementalCopy(locale).account, 'interface-language': t('studio.languageSwitcher'),
    lists: getListsLabel(locale), modules: getModuleShellCopy(locale).navigation,
    agents: getAgentsLabel(locale), integrations: getIntegrationsLabel(locale),
    help: getLocalizedHelpCopy(locale).navigation, feedback: getStudioFeedbackCopy(locale).heading,
    'google-play-feedback': getGooglePlayFeedbackCopy(locale).label,
  };
}
