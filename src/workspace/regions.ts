import { publicationWorkspaceRegions } from '../components/publicationWorkspaceLayout';

/** DTP owns the original region vocabulary. Authoring uses the same identities;
 * this is a presentation contract, not an OMI document field. */
export const workspaceRegions = publicationWorkspaceRegions;
export type WorkspaceRegion = typeof workspaceRegions[keyof typeof workspaceRegions];
