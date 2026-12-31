import { createRoot } from 'react-dom/client';
import { I18nContext, type I18nContextValue } from '../src/i18n/I18nProvider';
import { SignaturePreservation } from '../src/components/SignaturePreservation';
import type { OmiPublicationSignature } from '../src/services/authorSignatureApi';
import { preservationOptions } from '../src/services/signaturePreservation';

export async function showEvidence(signature: OmiPublicationSignature) {
  const options = await preservationOptions();
  const element = document.createElement('main');
  document.body.appendChild(element);
  createRoot(element).render(
    <I18nContext.Provider value={{ locale: 'hu' } as I18nContextValue}>
      <SignaturePreservation signature={signature} options={options} owner
        onUpdate={() => { throw Error('Read-only test fixture'); }} />
    </I18nContext.Provider>,
  );
}
