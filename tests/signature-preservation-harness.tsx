import { createRoot } from 'react-dom/client';
import { I18nContext, type I18nContextValue } from '../src/i18n/I18nProvider';
import { useStudioStore } from '../src/app/useStudioStore';
import { AuthorSignaturePanel } from '../src/components/AuthorSignaturePanel';
import { SignatureMonitor } from '../src/components/SignatureMonitor';
import type { OmiManuscript } from '../src/types/omi';

export function showManuscript(manuscript: OmiManuscript) {
  useStudioStore.getState().loadPreparedManuscript(manuscript);
  const element = document.createElement('main');
  document.body.appendChild(element);
  createRoot(element).render(
    <I18nContext.Provider value={{ locale: 'hu' } as I18nContextValue}>
      <SignatureMonitor />
      <AuthorSignaturePanel />
    </I18nContext.Provider>,
  );
  return () => useStudioStore.getState().manuscript;
}
