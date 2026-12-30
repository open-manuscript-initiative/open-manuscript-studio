import { workspaceRecoveryCopy } from '../i18n/workspaceRecovery';
import { projectCopy } from '../i18n/project';
import { useCodeEditor } from './code/useCodeEditor';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { CodeXml, FolderOpen, LogOut, Menu } from 'lucide-react';
import { useState } from 'react';

import { useTranslation } from '../i18n';
import { useAuthStore } from '../store/authStore';
import '../styles/closed-document.css';
import { StudioMenuWithHelp } from './StudioMenuWithHelp';
import { NewDocumentActions } from './NewDocumentActions';
import { ProfileSavedDocumentsSection } from './ProfileSavedDocumentsSection';

export function ClosedDocumentScreen() {
  const { locale, t } = useTranslation();
  const logout = useAuthStore((state) => state.logout);
  const loading = useAuthStore((state) => state.isLoading);
  const copy = getClosedDocumentCopy(locale);
  const recovery = workspaceRecoveryCopy(locale);
  const code = useCodeEditor(locale);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <main className="auth-page closed-document-page" aria-labelledby="closed-document-title">
      <section className="auth-card closed-document-card" inert={menuOpen} aria-hidden={menuOpen || undefined}>
        <div className="closed-document-account-actions">
          <button
            type="button"
            className="focus-menu-button"
            onClick={() => void logout()}
            disabled={loading}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>{t('auth.logout')}</span>
          </button>
        </div>
        <div className="auth-brand">
          <div className="auth-brand-name">OMI Studio</div>
          <div className="auth-brand-description">{copy.brand}</div>
        </div>
        <div className="auth-header">
          <h1 id="closed-document-title">{copy.title}</h1>
          <p>{/^(en|hu|de)\b/.test(locale) ? projectCopy(locale).closed : copy.description}</p>
        </div>
        <div className="auth-form">
          <NewDocumentActions variant="empty-workspace" />
          <button
            type="button"
            className="auth-primary-button"
            onClick={() => setMenuOpen(true)}
          >
            <FolderOpen size={18} aria-hidden="true" />
            {copy.open}
          </button>
          <button type="button" className="focus-menu-button" onClick={code.openCode}>
            <CodeXml size={18} aria-hidden="true" /> {code.label}
          </button>
          {code.dialog}
          <p className="auth-field-hint">
            <Menu size={15} aria-hidden="true" /> {copy.hint}
          </p>
        </div>
        {/* Identical for every account. Never probe the unowned session to show help. */}
        <details className="closed-document-recovery">
          <summary>{recovery.upgrade}</summary>
          <p>{recovery.guidance}</p>
        </details>
        <ProfileSavedDocumentsSection confirmOpen={false} />
      </section>

      <StudioMenuWithHelp
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />
    </main>
  );
}

function getClosedDocumentCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'closedDocument');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') {
    return {
      brand: 'Dokumentum nélküli munkatér',
      title: 'Nincs megnyitott dokumentum',
      description: 'Hozzon létre új tanulmányt vagy kötetet, vagy nyisson meg egy meglévő dokumentumot.',
      open: 'Dokumentum megnyitása vagy importálása',
      hint: 'A menüből OMI- vagy Word-dokumentumot is megnyithat.',
    };
  }

  if (locale === 'de') {
    return {
      brand: 'Arbeitsbereich ohne geöffnetes Dokument',
      title: 'Kein Dokument geöffnet',
      description: 'Erstellen Sie einen neuen Beitrag oder Band, oder öffnen Sie ein vorhandenes Dokument.',
      open: 'Dokument öffnen oder importieren',
      hint: 'Über das Menü können Sie OMI- oder Word-Dokumente öffnen.',
    };
  }

  return {
    brand: 'Workspace without an open document',
    title: 'No document is open',
    description: 'Create a new study or volume, or open an existing document.',
    open: 'Open or import a document',
    hint: 'Use the menu to open an OMI or Word document.',
  };
}
