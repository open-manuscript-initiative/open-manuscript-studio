import { createContribution, createPersonAgent, normalizeContributionRoles, normalizeCreditRoles, updatePersonAgent,
  type ContributorEditInput, type OmiAgent, type OmiContribution } from './identity';
import type { OmiManuscript } from '../types/omi';
import type { CreateChangeEventInput } from './versioning';

export type ContributionDraftInput = Partial<Pick<OmiContribution, 'roles' | 'corresponding' | 'attributionName' | 'includeInPublicationList' | 'creditRoles'>>
  & { competingInterests?: OmiContribution['competingInterests'] | null };
export interface ContributorDraft {
  manuscriptId: string;
  locale: string;
  targetId: string;
  baseAgents: OmiAgent[];
  baseContributions: OmiContribution[];
  agents: OmiAgent[];
  contributions: OmiContribution[];
  /** Keep untrimmed input while typing; normalization happens in the candidate records. */
  inputs: Record<string, ContributorEditInput>;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ordered = (items: OmiContribution[]) => [...items].sort((a,b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
const renumber = (items: OmiContribution[]) => items.map((item,i) => item.order === i+1 ? item : { ...item, order: i+1 });
export function createContributorDraft(source: OmiManuscript, targetId: string): ContributorDraft {
  const contributions = source.contributions.filter(item => item.targetId === targetId);
  const ids = new Set(contributions.map(item => item.agentId));
  const agents = source.agents.filter(item => ids.has(item.id));
  return { manuscriptId: source.id, locale: source.locale, targetId, baseAgents: agents, baseContributions: contributions,
    agents, contributions, inputs: {} };
}
export function editDraftContributor(draft: ContributorDraft, id: string, input: ContributorEditInput): ContributorDraft {
  const previous = draft.agents.find(item => item.id === id);
  if (!previous) return draft;
  return { ...draft, inputs: { ...draft.inputs, [id]: { ...draft.inputs[id], ...input } },
    agents: draft.agents.map(item => item.id === id ? updatePersonAgent(item, input) : item) };
}
export function editDraftContribution(draft: ContributorDraft, id: string, input: ContributionDraftInput): ContributorDraft {
  return { ...draft, contributions: draft.contributions.map(item => item.id === id ? {
    ...item, ...input, competingInterests: input.competingInterests === null ? undefined : input.competingInterests ?? item.competingInterests,
    roles: input.roles === undefined ? item.roles : normalizeContributionRoles(input.roles),
    creditRoles: input.creditRoles === undefined ? item.creditRoles : normalizeCreditRoles(input.creditRoles),
    attributionName: input.attributionName === undefined ? item.attributionName : input.attributionName,
    updatedAt: new Date().toISOString(),
  } : item) };
}
export function addDraftContributor(draft: ContributorDraft): { draft: ContributorDraft; agentId: string } {
  const agent = createPersonAgent({ givenName: 'New', familyName: 'Contributor', language: draft.locale });
  const contribution = createContribution(agent.id, draft.targetId, ['author'], draft.contributions.length+1);
  return { agentId: agent.id, draft: { ...draft, agents: [...draft.agents, agent], contributions: [...draft.contributions, contribution] } };
}
export function removeDraftContributor(draft: ContributorDraft, id: string): ContributorDraft {
  const contributions = renumber(ordered(draft.contributions.filter(item => item.id !== id)));
  const ids = new Set(contributions.map(item => item.agentId));
  return { ...draft, contributions, agents: draft.agents.filter(item => ids.has(item.id)) };
}
export function moveDraftContributor(draft: ContributorDraft, id: string, direction: 'up' | 'down'): ContributorDraft {
  const items = ordered(draft.contributions);
  const from = items.findIndex(item => item.id === id), to = from + (direction === 'up' ? -1 : 1);
  if (from < 0 || to < 0 || to >= items.length) return draft;
  [items[from], items[to]] = [items[to]!, items[from]!];
  return { ...draft, contributions: renumber(items) };
}
/** One transaction against the latest manuscript; text and other targets are never replaced. */
export function applyContributorDraft(source: OmiManuscript, draft: ContributorDraft) {
  const conflict = () => { throw new Error('Contributor metadata changed. Review the current data before saving.'); };
  if (source.id !== draft.manuscriptId
    || !equal(source.contributions.filter(item => item.targetId === draft.targetId), draft.baseContributions)) conflict();
  if (draft.targetId !== source.id && !hasSection(source.sections, draft.targetId)) conflict();
  const events: CreateChangeEventInput[] = [];
  const contributions = [...source.contributions.filter(item => item.targetId !== draft.targetId),
    ...draft.contributions.map(item => ({ ...item, attributionName: item.attributionName?.trim() || undefined }))];
  const agents = [...source.agents];
  for (const base of draft.baseAgents) {
    const next = draft.agents.find(item => item.id === base.id);
    // An unchanged shared author can safely have received updates elsewhere.
    if (next && equal(base, next)) continue;
    const current = source.agents.find(item => item.id === base.id);
    if (!equal(current, base)) conflict();
    if (!next && contributions.some(item => item.agentId === base.id)) continue;
    const index = agents.findIndex(item => item.id === base.id);
    if (next) agents[index] = next; else agents.splice(index,1);
    events.push({ operation: next ? 'agent.update' : 'agent.remove', targetId: base.id,
      path: `/agents/${base.id}`, previousValue: base, ...(next ? { nextValue: next } : {}) });
  }
  for (const agent of draft.agents.filter(item => !draft.baseAgents.some(base => base.id === item.id))) {
    if (source.agents.some(item => item.id === agent.id)) conflict();
    agents.push(agent);
    events.push({ operation: 'agent.create', targetId: agent.id, path: '/agents/-', nextValue: agent });
  }
  for (const previous of draft.baseContributions) {
    const next = contributions.find(item => item.id === previous.id);
    if (equal(previous,next)) continue;
    events.push({ operation: next ? 'contribution.update' : 'contribution.remove', targetId: previous.id,
      path: `/contributions/${previous.id}`, previousValue: previous, ...(next ? { nextValue: next } : {}) });
  }
  for (const next of draft.contributions.filter(item => !draft.baseContributions.some(base => base.id === item.id))) {
    if (source.contributions.some(item => item.id === next.id)) conflict();
    events.push({ operation: 'contribution.update', targetId: next.id, path: '/contributions/-', nextValue: next });
  }
  return { agents, contributions, events };
}
function hasSection(sections: OmiManuscript['sections'], id: string): boolean {
  return sections.some(section => section.id === id || hasSection(section.children ?? [], id));
}
