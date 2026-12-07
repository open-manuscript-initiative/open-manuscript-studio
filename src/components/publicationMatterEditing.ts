import { createContext, useContext } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { importPublicationMatterImage, stagePublicationMatter } from '../app/publicationMatterActions';
import { getAssetPayload } from '../services/assetRepository';
import type { OmiManuscript } from '../types/omi';
import type { PublicationMatterPageKind } from '../model/publicationMatter';

/** The same page editor can target a detached template or the active manuscript. */
export interface PublicationMatterEditing {
  manuscript: OmiManuscript;
  current(): OmiManuscript;
  stage: typeof stagePublicationMatter;
  upload(file: File, id: string): ReturnType<typeof importPublicationMatterImage>;
  read: typeof getAssetPayload;
  pageContent?(kind: PublicationMatterPageKind): string;
  preview?(content: string, locale?: string): string;
}

export const PublicationMatterEditingContext = createContext<PublicationMatterEditing | null>(null);
const current = () => useStudioStore.getState().manuscript;

export function usePublicationMatterEditing(): PublicationMatterEditing {
  const draft = useContext(PublicationMatterEditingContext);
  const manuscript = useStudioStore(state => state.manuscript);
  return draft ?? { manuscript, current, stage: stagePublicationMatter, upload: importPublicationMatterImage, read: getAssetPayload };
}
