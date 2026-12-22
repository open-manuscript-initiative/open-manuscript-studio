import { ResearchPublicationPanel } from '../../modules/researchPublication/ResearchPublicationPanel';
import { codePublicationSource } from '../../modules/researchPublication/review';
import type { ResultProps } from './CodeOutputActions';

export default function CodeResultReview({ locale, current, visual, runText }: ResultProps) {
  return <ResearchPublicationPanel locale={locale} revision={visual}
    createSource={recorded => codePublicationSource(visual, runText(), recorded)}
    isCurrent={revision => revision === visual && (!current || current())} />;
}
