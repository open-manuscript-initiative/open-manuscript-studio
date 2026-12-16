import { useStudioStore } from '../../src/app/useStudioStore';

// Loaded only in Playwright's isolated page. Static imports finish before the
// test calls any of these synchronous helpers, even on a cold Vite server.
const printStudy = {
  setTitle(title: string) {
    useStudioStore.getState().setTitle(title);
  },
  checkpoint() {
    useStudioStore.getState().checkpoint('manual');
  },
  snapshot() {
    return JSON.stringify(useStudioStore.getState().manuscript);
  },
  loadFitPages() {
    const { manuscript, loadManuscript } = useStudioStore.getState();
    loadManuscript({
      ...manuscript,
      sections: [{
        id: 'preview-section', title: 'Preview',
        blocks: Array.from({ length: 60 }, (_, i) => ({
          id: 'p' + i, type: 'paragraph', content: 'Typesetting sample. '.repeat(20),
        })),
      }],
    });
  },
};

declare global {
  interface Window { __omiPrintStudy: typeof printStudy }
}

window.__omiPrintStudy = printStudy;
