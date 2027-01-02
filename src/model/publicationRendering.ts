import type {
  ContributionRole,
  OmiAffiliationAssertion,
} from './identity.ts';
import {
  getPublicationFrontMatterRules,
  type OmiPublicationFrontMatterRules,
} from './frontMatter.ts';
import {
  publicationReadinessSummary,
  resolvePublicationProfile,
  validateManuscriptForPublication,
  type OmiPublicationProfile,
  type OmiPublicationProfileIssue,
} from './publicationProfile.ts';
import { formatHierarchicalSectionNumber } from './sectionNumbering.ts';
import { getParentSectionId, withParentSectionId } from './sectionStructure.ts';
import { normalizeSectionLayout } from './sectionLayout';
import type {
  OmiBlock,
  OmiManuscript,
  OmiSection,
  OmiSectionLayout,
} from '../types/omi.ts';

export const OMI_PUBLICATION_RENDERING_MODEL =
  'omi-publication-rendering-context-alpha-0.1' as const;
export const OMI_PUBLICATION_RENDERER_VERSION = '0.1.0-alpha.1' as const;

export interface OmiRenderedAffiliation {
  id: string;
  organizationName: string;
  organizationIdentifier?: string;
  department?: string;
  position?: string;
}

export interface OmiRenderedContributor {
  contributionId: string;
  agentId: string;
  displayName: string;
  givenName?: string;
  familyName?: string;
  roles: ContributionRole[];
  corresponding: boolean;
  order: number;
  orcid?: string;
  affiliations: OmiRenderedAffiliation[];
}

export interface OmiRenderedSection {
  id: string;
  parentSectionId?: string;
  title: string;
  number?: string;
  depth: number;
  blocks: OmiBlock[];
  layout?: OmiSectionLayout;
  children: OmiRenderedSection[];
}

export interface OmiPublicationRenderingContext {
  model: typeof OMI_PUBLICATION_RENDERING_MODEL;
  rendererVersion: typeof OMI_PUBLICATION_RENDERER_VERSION;
  manuscriptId: string;
  manuscriptVersion: string;
  headRevisionId: string;
  locale: string;
  profile: OmiPublicationProfile;
  frontMatterRules: OmiPublicationFrontMatterRules;
  title: string;
  subtitle?: string;
  motto?: string;
  abstract?: string;
  keywords: string[];
  contributors: OmiRenderedContributor[];
  sections: OmiRenderedSection[];
  publicationIssues: OmiPublicationProfileIssue[];
  readiness: {
    errors: number;
    warnings: number;
    ready: boolean;
  };
}

/**
 * Creates the format-independent publication view consumed by renderers.
 *
 * The function never mutates the manuscript. Profile rules are resolved into
 * derived numbering/presentation context while scholarly identities, blocks,
 * citations and references remain authoritative in the source manuscript.
 */
export function buildPublicationRenderingContext(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
): OmiPublicationRenderingContext {
  const publicationIssues = validateManuscriptForPublication(manuscript, profile);

  return {
    model: OMI_PUBLICATION_RENDERING_MODEL,
    rendererVersion: OMI_PUBLICATION_RENDERER_VERSION,
    manuscriptId: manuscript.id,
    manuscriptVersion: manuscript.version,
    headRevisionId: manuscript.headRevisionId,
    locale: manuscript.locale,
    profile,
    frontMatterRules: getPublicationFrontMatterRules(profile),
    title: manuscript.title,
    subtitle: optional(manuscript.subtitle),
    motto: optional(manuscript.motto),
    abstract: optional(manuscript.abstract),
    keywords: manuscript.keywords.filter((keyword) => keyword.trim()),
    contributors: collectPublicationContributors(manuscript),
    sections: buildRenderedSectionTree(manuscript.sections, profile),
    publicationIssues,
    readiness: publicationReadinessSummary(publicationIssues),
  };
}

/**
 * Builds the public contributor view used by publication renderers.
 * Restricted/private identity assertions must never leak into an export merely
 * because the containing agent is part of a public author contribution.
 */
export function collectPublicationContributors(
  manuscript: Pick<OmiManuscript, 'id' | 'agents' | 'contributions' | 'documentStructure'>
    & Partial<Pick<OmiManuscript, 'sections'>>,
): OmiRenderedContributor[] {
  // A standalone study stores its byline on the study root. A manuscript-level
  // author assignment (including a restricted one) always takes precedence.
  let authorTargetId = manuscript.id;
  if (manuscript.documentStructure?.kind === 'study' && manuscript.sections &&
      !manuscript.contributions.some(item => item.targetId === manuscript.id && item.roles.includes('author'))) {
    const roots = manuscript.sections.filter(section => !getParentSectionId(section));
    if (roots.length === 1) authorTargetId = roots[0]!.id;
  }
  const agentMap = new Map(manuscript.agents.map((agent) => [agent.id, agent]));

  return manuscript.contributions
    .filter(
      (contribution) =>
        contribution.targetId === authorTargetId &&
        contribution.roles.includes('author') &&
        contribution.visibility === 'public',
    )
    .sort(
      (left, right) =>
        (left.order ?? Number.MAX_SAFE_INTEGER) -
        (right.order ?? Number.MAX_SAFE_INTEGER),
    )
    .flatMap((contribution, index) => {
      const agent = agentMap.get(contribution.agentId);
      if (!agent || agent.type !== 'person') return [];

      const publicNames = agent.names.filter(
        (name) => name.visibility === 'public',
      );
      const preferred =
        publicNames.find((name) => name.preferred) ?? publicNames[0];
      const displayName =
        contribution.attributionName?.trim() || preferred?.value?.trim();
      if (!displayName) return [];

      const affiliations = agent.affiliations
        .filter((affiliation) => affiliation.visibility === 'public')
        .map(toRenderedAffiliation);
      const publicOrcid = agent.identifiers.find(
        (identifier) =>
          identifier.visibility === 'public' &&
          identifier.scheme.trim().toLowerCase() === 'orcid' &&
          Boolean(
            (identifier.normalizedValue || identifier.value).trim(),
          ),
      );
      const orcidValue =
        publicOrcid?.normalizedValue.trim() || publicOrcid?.value.trim();

      return [
        {
          contributionId: contribution.id,
          agentId: agent.id,
          displayName,
          givenName: optional(preferred?.givenName),
          familyName: optional(preferred?.familyName),
          roles: [...contribution.roles],
          corresponding: contribution.corresponding === true,
          order: contribution.order ?? index + 1,
          orcid: orcidValue
            ? `https://orcid.org/${orcidValue.replace(
                /^https?:\/\/orcid\.org\//i,
                '',
              )}`
            : undefined,
          affiliations,
        },
      ];
    });
}

export function buildRenderedSectionTree(
  sections: readonly OmiSection[],
  profile: OmiPublicationProfile,
): OmiRenderedSection[] {
  // Core OMI accepts both flat parentSectionId order and embedded
  // section.children trees. Resolve both into one *derived* preorder without
  // rewriting scholarly manuscript storage or changing original object IDs.
  const orderedSections = flattenPublicationSections(sections);
  const nodeMap = new Map<string, OmiRenderedSection>();

  for (const section of orderedSections) {
    const parentSectionId = getParentSectionId(section);
    const depth = sectionDepth(orderedSections, section.id);
    const number =
      depth < profile.rules.sections.maxNumberedDepth
        ? formatHierarchicalSectionNumber(
            orderedSections,
            section.id,
            profile.rules.sections.numberingStyle,
          )
        : '';

    nodeMap.set(section.id, {
      id: section.id,
      parentSectionId,
      title: section.title,
      number: number || undefined,
      depth,
      blocks: section.blocks,
      layout: normalizeSectionLayout(section.layout),
      children: [],
    });
  }

  const roots: OmiRenderedSection[] = [];

  for (const section of orderedSections) {
    const node = nodeMap.get(section.id);
    if (!node) continue;

    const parent = node.parentSectionId
      ? nodeMap.get(node.parentSectionId)
      : undefined;

    if (parent && parent.id !== node.id) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

function flattenPublicationSections(sections: readonly OmiSection[]): OmiSection[] {
  const flattened: OmiSection[] = [];
  const active = new Set<object>();
  function visit(section: OmiSection, embeddedParentId?: string): void {
    // Malformed cyclic trees are rejected elsewhere by structural validation.
    // Do not hang a rendering worker on an unexpected object reference cycle.
    if (active.has(section)) return;
    active.add(section);
    flattened.push(embeddedParentId
      ? withParentSectionId(section, embeddedParentId)
      : section);
    for (const child of section.children ?? []) visit(child, section.id);
    active.delete(section);
  }
  for (const section of sections) visit(section);
  return flattened;
}

function sectionDepth(
  sections: readonly OmiSection[],
  sectionId: string,
): number {
  const map = new Map(sections.map((section) => [section.id, section]));
  const visited = new Set<string>();
  let current = map.get(sectionId);
  let depth = 0;

  while (current) {
    const parentId = getParentSectionId(current);
    if (!parentId || visited.has(parentId)) break;
    visited.add(parentId);
    const parent = map.get(parentId);
    if (!parent) break;
    depth += 1;
    current = parent;
  }

  return depth;
}

function toRenderedAffiliation(
  affiliation: OmiAffiliationAssertion,
): OmiRenderedAffiliation {
  const publicOrganizationIdentifier =
    affiliation.organizationIdentifier?.visibility === 'public'
      ? affiliation.organizationIdentifier
      : undefined;

  return {
    id: affiliation.id,
    organizationName: affiliation.organizationName,
    organizationIdentifier:
      publicOrganizationIdentifier?.normalizedValue ||
      publicOrganizationIdentifier?.value ||
      undefined,
    department: optional(affiliation.department),
    position: optional(affiliation.position),
  };
}

function optional(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}
