import validateEnvelope from '../../schemas/generated/researchProject.js';
import { isWorkspace, readWorkspace, type Workspace } from './model';

const resourceType = 'org.omi.mechanics';
const mediaType = 'application/json';
const maxBytes = 2 * 1024 * 1024;
type Resource = {
  resourceId: string;
  resourceType: string;
  schemaVersion: string;
  mediaType: string;
  inline?: unknown;
  path?: string;
  [key: string]: unknown;
};
export type MechanicsProject = {
  format: 'omi-research-project';
  version: '0.1.0';
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  resources: Resource[];
  [key: string]: unknown;
};
export type MechanicsSelection = Readonly<{
  projectId: string;
  resourceId: string;
  resourceType: typeof resourceType;
  mediaType: typeof mediaType;
  schemaVersion: string;
}>;
type ProjectStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
const identified = (r: Resource) => r.resourceType === resourceType;
const activeKey = (key: string) => key + ':active-project';
const projectKey = (key: string, id: string) => key + ':project:' + encodeURIComponent(id);

function mechanicsResource(project: MechanicsProject): Resource {
  const resources = project.resources.filter(identified);
  if (
    resources.length !== 1 ||
    new Set(project.resources.map((r) => r.resourceId)).size !== project.resources.length ||
    project.resources.some((r) => r.path !== undefined)
  )
    throw Error('invalid project resources');
  const resource = resources[0];
  if (resource.mediaType !== mediaType || !['1', '2'].includes(resource.schemaVersion))
    throw Error('unsupported mechanics resource');
  return resource;
}
function requiresV2(workspace: Workspace): boolean {
  return workspace.cases.some((s) => s.version === 2);
}
function checkedWorkspace(resource: Resource): Workspace {
  if (!isWorkspace(resource.inline) || (resource.schemaVersion === '1' && requiresV2(resource.inline)))
    throw Error('invalid resource');
  return resource.inline;
}
export function mechanicsSelection(project: MechanicsProject): MechanicsSelection {
  const resource = mechanicsResource(project);
  checkedWorkspace(resource);
  return {
    projectId: project.projectId,
    resourceId: resource.resourceId,
    resourceType,
    mediaType,
    schemaVersion: resource.schemaVersion,
  };
}
function selectedResource(project: MechanicsProject, selection: MechanicsSelection): Resource {
  const resource = mechanicsResource(project);
  if (
    project.projectId !== selection.projectId ||
    resource.resourceId !== selection.resourceId ||
    resource.resourceType !== selection.resourceType ||
    resource.mediaType !== selection.mediaType ||
    resource.schemaVersion !== selection.schemaVersion
  )
    throw Error('mechanics selection changed');
  checkedWorkspace(resource);
  return resource;
}
export function projectWorkspace(project: MechanicsProject): Workspace {
  return checkedWorkspace(mechanicsResource(project));
}
export function selectedMechanicsWorkspace(
  project: MechanicsProject,
  selection: MechanicsSelection,
): Workspace {
  return checkedWorkspace(selectedResource(project, selection));
}
export function parseMechanicsProject(raw: string): MechanicsProject {
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw Error('project limit');
  const value: unknown = JSON.parse(raw);
  if (!validateEnvelope(value)) throw Error('invalid project');
  const project = value as MechanicsProject;
  if (Date.parse(project.updatedAt) < Date.parse(project.createdAt)) throw Error('invalid project');
  const resource = mechanicsResource(project);
  // Recognize the previously deployed mislabeled v1 strength workspace only.
  // Other versions/unknown shapes fail closed. Keep every other descriptor and
  // project field intact; importing never overwrites the supplied file.
  if (resource.schemaVersion === '1') {
    const inline = resource.inline as Partial<Workspace> | undefined;
    if (!Array.isArray(inline?.cases) || !inline.cases.every((s) => s?.version === 1))
      throw Error('invalid v1 resource');
    const workspace = readWorkspace(inline);
    if (requiresV2(workspace))
      return {
        ...project,
        resources: project.resources.map((r) =>
          r === resource ? { ...r, schemaVersion: '2', inline: workspace } : r,
        ),
      };
  }
  checkedWorkspace(resource);
  return project;
}
export function createMechanicsProject(
  workspace: Workspace,
  id: string,
  title: string,
  now = new Date().toISOString(),
): MechanicsProject {
  if (!isWorkspace(workspace)) throw Error('invalid workspace');
  return {
    format: 'omi-research-project',
    version: '0.1.0',
    projectId: id,
    title,
    createdAt: now,
    updatedAt: now,
    resources: [
      {
        resourceId: id + ':mechanics',
        resourceType,
        schemaVersion: requiresV2(workspace) ? '2' : '1',
        mediaType,
        inline: workspace,
      },
    ],
  };
}
// Payload-only edits preserve the selected descriptor (including its version),
// other resources, and project metadata. Schema migration is a separate step.
export function updateMechanicsProject(
  project: MechanicsProject,
  selection: MechanicsSelection,
  workspace: Workspace,
  now = new Date().toISOString(),
): MechanicsProject {
  const resource = selectedResource(project, selection);
  if (!isWorkspace(workspace) || (resource.schemaVersion === '1' && requiresV2(workspace)))
    throw Error('mechanics workspace requires migration');
  return {
    ...project,
    updatedAt: new Date(
      Math.max(Date.parse(now), Date.parse(project.updatedAt), Date.parse(project.createdAt)),
    ).toISOString(),
    resources: project.resources.map((r) => (r === resource ? { ...r, inline: workspace } : r)),
  };
}
export function upgradeMechanicsResource(
  project: MechanicsProject,
  selection: MechanicsSelection,
): MechanicsProject {
  const resource = selectedResource(project, selection);
  if (resource.schemaVersion === '2') return project;
  return {
    ...project,
    resources: project.resources.map((r) => (r === resource ? { ...r, schemaVersion: '2' } : r)),
  };
}
// Adding the first v2 case explicitly upgrades the enclosing module resource.
// A v2 resource never silently downgrades, even after deleting its last v2 case.
export function editMechanicsProject(
  project: MechanicsProject,
  selection: MechanicsSelection,
  workspace: Workspace,
  now = new Date().toISOString(),
): MechanicsProject {
  const resource = selectedResource(project, selection);
  if (!isWorkspace(workspace)) throw Error('invalid workspace');
  if (resource.schemaVersion === '1' && requiresV2(workspace)) {
    const migrated = upgradeMechanicsResource(project, selection);
    return updateMechanicsProject(migrated, mechanicsSelection(migrated), workspace, now);
  }
  return updateMechanicsProject(project, selection, workspace, now);
}
// The selector belongs to the account/workspace. Every cache entry belongs to a
// portable project ID. Never fall back to another project on an unreadable pointer.
export function readMechanicsProject(storage: ProjectStorage, key: string): MechanicsProject | undefined {
  const id = storage.getItem(activeKey(key));
  if (id === null) return;
  if (!id || id.length > 256) throw Error('invalid project selector');
  const raw = storage.getItem(projectKey(key, id));
  if (raw === null) throw Error('missing project');
  const project = parseMechanicsProject(raw);
  if (project.projectId !== id) throw Error('wrong project');
  return project;
}
// Recovery is a byte export, not a successful parse or an active-project
// replacement. Never resolve a different project if the selector is broken.
export function readMechanicsRecovery(storage: ProjectStorage, key: string): string | null {
  const id = storage.getItem(activeKey(key));
  if (id === null) return storage.getItem(key);
  if (!id || id.length > 256) return null;
  return storage.getItem(projectKey(key, id));
}
export function loadMechanicsProject(
  storage: ProjectStorage,
  key: string,
  fallback: MechanicsProject,
): MechanicsProject {
  const active = readMechanicsProject(storage, key);
  if (active) return active;
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw Error('legacy limit');
  const legacy = readWorkspace(JSON.parse(raw));
  return editMechanicsProject(fallback, mechanicsSelection(fallback), legacy);
}
export function saveMechanicsProject(storage: ProjectStorage, key: string, project: MechanicsProject): void {
  const validated = parseMechanicsProject(JSON.stringify(project));
  const raw = JSON.stringify(validated);
  const entry = projectKey(key, validated.projectId);
  // Preserve the original v1 bytes before upgrading that cache. If
  // the backup or new write fails, never move the active selector.
  const previous = storage.getItem(entry);
  if (previous !== null && mechanicsSelection(validated).schemaVersion === '2') {
    let legacyV1 = false;
    try {
      const old = JSON.parse(previous) as MechanicsProject;
      if (old.projectId === validated.projectId && mechanicsResource(old).schemaVersion === '1') {
        parseMechanicsProject(previous);
        legacyV1 = true;
      }
    } catch {
      /* An explicit replacement of an unreadable record is not a migration. */
    }
    if (legacyV1 && storage.getItem(entry + ':legacy-v1') === null)
      storage.setItem(entry + ':legacy-v1', previous);
  }
  storage.setItem(entry, raw);
  storage.setItem(activeKey(key), validated.projectId);
  // Keep the original legacy workspace for recovery; no implicit deletion.
}
