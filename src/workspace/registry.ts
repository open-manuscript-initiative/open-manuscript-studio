import { publicationCommandDefinitions } from '../components/publicationCommands';
import { publicationPanelIds, type PublicationToolId, type PublicationWorkspacePanel } from '../components/publicationWorkspaceLayout';
import type { WorkflowTask } from '../model/workflowRole';

/** UI presentation only: workspace IDs are never document types or permissions. */
export const workspaceIds = ['manuscript', 'proofreading', 'publication'] as const;
export type WorkspaceId = typeof workspaceIds[number];
export type WorkspacePanelId = 'outline' | 'research-modules' | 'notes' | 'references'
  | 'proofing' | 'comments' | 'language-checking' | 'history' | 'validation' | `publication:${PublicationWorkspacePanel}`;

export interface WorkspaceDefinition {
  readonly labelKey: string;
  readonly icon: 'file-pen-line' | 'spell-check' | 'layout-template';
  readonly surface: 'continuous' | 'paginated';
  readonly leftPanels: readonly WorkspacePanelId[];
  readonly dockPanels: readonly WorkspacePanelId[];
}

export const workspaceRegistry = {
  manuscript: { labelKey: 'workspace.manuscript', icon: 'file-pen-line', surface: 'continuous',
    leftPanels: ['outline'], dockPanels: ['research-modules', 'notes', 'references'] },
  proofreading: { labelKey: 'workspace.proofreading', icon: 'spell-check', surface: 'continuous',
    leftPanels: ['outline'], dockPanels: ['proofing', 'comments', 'language-checking', 'history', 'validation'] },
  publication: { labelKey: 'workspace.publication', icon: 'layout-template', surface: 'paginated',
    leftPanels: ['publication:thumbnails'], dockPanels: publicationPanelIds.map(id => `publication:${id}` as const) },
} as const satisfies Record<WorkspaceId, WorkspaceDefinition>;

export const workspaceMenuCategories = [
  'file', 'edit', 'document', 'insert', 'format', 'layout', 'objects', 'research',
  'proofreading', 'publishing', 'integrations', 'view', 'workspace', 'help',
] as const;
export type WorkspaceMenuCategory = typeof workspaceMenuCategories[number];

/** Routes, not authorization or executable handlers. Every legacy workflow task
 * remains distinct. The file menu contains the old "document" lifecycle route;
 * semantic metadata belongs to the old "manuscript" route. */
export type LegacyMenuRoute = WorkflowTask | 'account' | 'interface-language' | 'help' | 'feedback' | 'google-play-feedback';
export const legacyMenuCategories = {
  document: 'file', manuscript: 'document', contributors: 'document', translations: 'integrations',
  notes: 'insert', references: 'research', history: 'edit', validation: 'document',
  'editorial-workflow': 'proofreading', assignments: 'proofreading', signatures: 'document',
  'publication-editor': 'workspace', publication: 'publishing', tools: 'document',
  settings: 'workspace', lists: 'insert', modules: 'research', agents: 'integrations',
  integrations: 'integrations', account: 'workspace', 'interface-language': 'workspace',
  help: 'help', feedback: 'help', 'google-play-feedback': 'help',
} as const satisfies Record<LegacyMenuRoute, WorkspaceMenuCategory>;

/** Retain original DTP command IDs and the existing registry's execution
 * semantics. Namespace the unified lookup key to avoid e.g. confusing
 * publication style save with native document save. */
export const publicationMenuCategories = {
  styles: 'publishing', save: 'publishing', reset: 'publishing',
  pageStyles: 'layout', thumbnails: 'layout', page: 'layout', margins: 'layout',
  paragraphStyles: 'format', typography: 'format', frames: 'objects',
  resources: 'objects', tableStyles: 'format', proofing: 'proofreading',
  export: 'publishing', view: 'view', units: 'view', ruler: 'view',
  presentation: 'view', workspace: 'workspace', ojs: 'integrations',
} as const satisfies Record<PublicationToolId, WorkspaceMenuCategory>;

/** Action families are an inventory for migration, not additional handlers.
 * Child operations keep their current component/service authorization. */
export const legacyActionInventory = {
  'file.new': ['file', 'NewDocumentActions'],
  'file.open': ['file', 'DocumentMenuView / StudioMenuWithHelp'],
  'file.recent': ['file', 'ProfileSavedDocumentsSection'],
  'file.save': ['file', 'DocumentMenuView.saveNative'],
  'file.saveAs': ['file', 'DocumentMenuView.saveNative'],
  'file.atomicCopy': ['file', 'DocumentMenuView.saveAtomicCopy'],
  'file.mobileCopy': ['file', 'DocumentMenuView.saveMobileCopy'],
  'file.portableCopy': ['file', 'DocumentMenuView.savePortableCopy'],
  'file.backup': ['file', 'DocumentMenuView.savePortableBackup'],
  'file.cloudDocuments': ['file', 'CloudStorageSettings'],
  'file.importDocx': ['file', 'DocxImportPanel'],
  'file.importOdt': ['file', 'OdtImportPanel'],
  'file.close': ['file', 'DocumentMenuView / StudioMenuWithHelp'],
  'edit.undo': ['edit', 'UndoRedoControls'],
  'edit.redo': ['edit', 'UndoRedoControls'],
  'edit.searchReplace': ['edit', 'SearchReplaceOverlay'],
  'insert.note': ['insert', 'HeaderNoteInsertButton'],
  'insert.visual': ['insert', 'VisualInsertPanel'],
  'insert.generatedList': ['insert', 'VisualInsertPanel / ListsPanel'],
  'insert.moduleContribution': ['insert', 'ResearchModuleInsertPanel'],
  'insert.link': ['insert', 'RichTextToolbar'],
  'insert.noteCitation': ['insert', 'HeaderFormattingPanel'],
  'insert.specialCharacter': ['insert', 'RichTextToolbar'],
  'format.bold': ['format', 'RichTextToolbar'],
  'format.italic': ['format', 'RichTextToolbar'],
  'format.underline': ['format', 'RichTextToolbar'],
  'format.strike': ['format', 'RichTextToolbar'],
  'format.smallCaps': ['format', 'RichTextToolbar'],
  'format.superscript': ['format', 'RichTextToolbar'],
  'format.subscript': ['format', 'RichTextToolbar'],
  'format.character': ['format', 'DirectFormattingPanel / HeaderFormattingPanel'],
  'format.paragraph': ['format', 'RichTextToolbar'],
  'format.lists': ['format', 'RichTextToolbar'],
  'format.blockquote': ['format', 'RichTextToolbar'],
  'format.code': ['format', 'RichTextToolbar'],
  'format.hardBreak': ['format', 'RichTextToolbar'],
  'format.clearMarks': ['format', 'RichTextToolbar'],
  'format.language': ['format', 'RichTextToolbar'],
  'view.outline': ['view', 'DesktopDocumentOutline / Header'],
  'view.studyNotes': ['view', 'Header'],
  'view.formattingToolbar': ['view', 'HeaderFormattingButton'],
  'proofreading.panel': ['proofreading', 'ProofingPanel / Header'],
  'publishing.profile': ['publishing', 'PublicationProfilePanel'],
  'publishing.idmlStyleImport': ['publishing', 'IdmlPublicationStyleImportPanel'],
  'publishing.exports': ['publishing', 'ExportFormatsPanel / PublicationStyleExportPanel'],
  'publishing.jats': ['publishing', 'JatsExportPanel'],
  'publishing.html': ['publishing', 'HtmlExportPanel'],
  'publishing.artifact': ['publishing', 'PublicationArtifactPanel'],
  'publishing.newsletter': ['publishing', 'NewsletterPublishingPanel'],
  'integrations.directSubmission': ['integrations', 'DirectSubmissionPanel'],
  'integrations.ompRevision': ['integrations', 'StudioMenuWithHelp.sendOmpRevision'],
  'account.logout': ['workspace', 'StudioMenu'],
  'workspace.moduleSettings': ['workspace', 'ResearchModuleSettings'],
  'workspace.memorySettings': ['workspace', 'EditorMemorySettings'],
  'workspace.appearance': ['workspace', 'MenuAppearanceSettings'],
  'workspace.contentLanguage': ['workspace', 'ContentLanguageSettings'],
  'workspace.cloudSettings': ['workspace', 'CloudStorageSettings'],
  'help.feedback': ['help', 'StudioFeedbackPanel'],
} as const satisfies Record<string, readonly [WorkspaceMenuCategory, string]>;
export type LegacyActionId = keyof typeof legacyActionInventory;
export type WorkspaceCommandId = `route:${LegacyMenuRoute}` | `publication:${PublicationToolId}` | `action:${LegacyActionId}`;
export type WorkspaceCommandDescriptor =
  | { id: `route:${LegacyMenuRoute}`; category: WorkspaceMenuCategory; source: 'studio-menu'; route: LegacyMenuRoute }
  | { id: `publication:${PublicationToolId}`; category: WorkspaceMenuCategory; source: 'publication'; command: PublicationToolId }
  | { id: `action:${LegacyActionId}`; category: WorkspaceMenuCategory; source: 'legacy-action'; action: LegacyActionId; owner: string };

export function listWorkspaceCommands(): readonly WorkspaceCommandDescriptor[] {
  return [
    ...Object.keys(legacyMenuCategories).map((key): WorkspaceCommandDescriptor => {
      const route = key as LegacyMenuRoute;
      return { id: `route:${route}`, category: legacyMenuCategories[route], source: 'studio-menu', route };
    }),
    ...Object.keys(publicationCommandDefinitions).map((key): WorkspaceCommandDescriptor => {
      const command = key as PublicationToolId;
      return { id: `publication:${command}`, category: publicationMenuCategories[command], source: 'publication', command };
    }),
    ...Object.keys(legacyActionInventory).map((key): WorkspaceCommandDescriptor => {
      const action = key as LegacyActionId;
      const [category, owner] = legacyActionInventory[action];
      return { id: `action:${action}`, category, source: 'legacy-action', action, owner };
    }),
  ];
}

/** Descriptors alone do not authorize execution. The UWS-08 menu adapter
 * delegates to current owning controllers; backend permission checks remain required. */
export function findWorkspaceCommand(id: WorkspaceCommandId): WorkspaceCommandDescriptor | undefined {
  return listWorkspaceCommands().find(command => command.id === id);
}
