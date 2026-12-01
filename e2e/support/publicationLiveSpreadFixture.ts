import { useStudioStore } from '../../src/app/useStudioStore';
import { clonePublicationStyleTemplate, PUBLICATION_STYLE_STORAGE_KEY } from '../../src/services/publicationStyleExport';

// E2E-only Vite module. Static imports avoid a CDP-awaited dynamic import
// promise being garbage collected before the test fixture has loaded.
declare global {
  interface Window { __omiLiveSpreadReady?: boolean }
}

const style = clonePublicationStyleTemplate();
style.page.facingPages = true;
style.page.pageNumberStart = 1;
localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
const current = useStudioStore.getState().manuscript;
useStudioStore.getState().loadManuscript({
  ...current,
  title: 'Live layout',
  sections: [{ id: 's', title: '', blocks: Array.from({ length: 45 }, (_, i) => ({
    id: 'live-' + i, type: 'paragraph', content: 'Short paragraph ' + i,
  })) }],
});
window.__omiLiveSpreadReady = true;
