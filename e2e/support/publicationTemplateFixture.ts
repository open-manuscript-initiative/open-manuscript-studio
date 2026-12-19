import { createAndOpenBlankOmiDocument } from '../../src/app/newDocumentActions';
import { useStudioStore } from '../../src/app/useStudioStore';
import { getAppliedPublicationTemplate } from '../../src/model/publicationTemplates';
import { resumeLastSessionPersistence } from '../../src/app/lastSessionPersistence';

// Load the dependencies as a Vite module. Chromium can collect a dynamic
// import awaited through page.evaluate during the workspace transition.
const fixture = {
  read() {
    const { manuscript } = useStudioStore.getState();
    return {
      title: manuscript.title,
      isbn: manuscript.titleMatter?.isbn,
      seriesTitle: manuscript.titleMatter?.seriesTitle,
      width: getAppliedPublicationTemplate(manuscript)?.style.page.width,
    };
  },
  checkpoint() {
    useStudioStore.getState().checkpoint('manual');
    return resumeLastSessionPersistence();
  },
};

declare global {
  interface Window { __omiTemplateTarget?: typeof fixture }
}

createAndOpenBlankOmiDocument({
  kind: 'volume', publicationKind: 'volume', title: 'Target volume', locale: 'en',
  titleMatter: { isbn: '978-3-16-148410-0' },
});
window.__omiTemplateTarget = fixture;
