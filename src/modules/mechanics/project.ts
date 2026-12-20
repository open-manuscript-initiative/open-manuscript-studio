import validateEnvelope from '../../schemas/generated/researchProject.js';
import { isWorkspace, type Workspace } from './model';

const resourceType = 'org.omi.mechanics';
const maxBytes = 2 * 1024 * 1024;
type Resource = { resourceId: string; resourceType: string; schemaVersion: string; mediaType: string; inline?: unknown; path?: string; [key: string]: unknown };
export type MechanicsProject = { format: 'omi-research-project'; version: '0.1.0'; projectId: string; title: string; createdAt: string; updatedAt: string; resources: Resource[]; [key: string]: unknown };
type ProjectStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };
const identified = (r: Resource) => r.resourceType === resourceType;
const activeKey = (key: string) => key + ':active-project';
const projectKey = (key: string, id: string) => key + ':project:' + encodeURIComponent(id);

export function projectWorkspace(project: MechanicsProject): Workspace {
  return project.resources.find(identified)!.inline as Workspace;
}
export function parseMechanicsProject(raw: string): MechanicsProject {
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw Error('project limit');
  const value: unknown = JSON.parse(raw);
  if (!validateEnvelope(value)) throw Error('invalid project');
  const project = value as MechanicsProject;
  if (new Set(project.resources.map(r => r.resourceId)).size !== project.resources.length ||
      project.resources.some(r => r.path !== undefined) ||
      project.resources.filter(identified).length !== 1 ||
      Date.parse(project.updatedAt) < Date.parse(project.createdAt)) throw Error('invalid project');
  const resource = project.resources.find(identified)!;
  if (resource.schemaVersion !== '1' || resource.mediaType !== 'application/json' || !isWorkspace(resource.inline)) throw Error('invalid resource');
  return project;
}
export function createMechanicsProject(workspace: Workspace, id: string, title: string, now = new Date().toISOString()): MechanicsProject {
  return { format: 'omi-research-project', version: '0.1.0', projectId: id, title,
    createdAt: now, updatedAt: now, resources: [{ resourceId: id + ':mechanics', resourceType,
      schemaVersion: '1', mediaType: 'application/json', inline: workspace }] };
}
export function updateMechanicsProject(project: MechanicsProject, workspace: Workspace, now = new Date().toISOString()): MechanicsProject {
  return { ...project, updatedAt: new Date(Math.max(Date.parse(now), Date.parse(project.updatedAt))).toISOString(),
    resources: project.resources.map(r => identified(r) ? { ...r, inline: workspace } : r) };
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
export function loadMechanicsProject(storage: ProjectStorage, key: string, fallback: MechanicsProject): MechanicsProject {
  const active = readMechanicsProject(storage, key);
  if (active) return active;
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw Error('legacy limit');
  const legacy: unknown = JSON.parse(raw);
  if (!isWorkspace(legacy)) throw Error('invalid legacy project');
  return updateMechanicsProject(fallback, legacy);
}
export function saveMechanicsProject(storage: ProjectStorage, key: string, project: MechanicsProject): void {
  const raw = JSON.stringify(project);
  parseMechanicsProject(raw);
  storage.setItem(projectKey(key, project.projectId), raw);
  storage.setItem(activeKey(key), project.projectId);
  // Keep the original legacy workspace for recovery; no implicit deletion.
}

