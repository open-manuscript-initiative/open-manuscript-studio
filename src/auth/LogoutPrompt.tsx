import { useEffect, useRef, useState } from 'react';
import { saveBeforeClose } from '../app/saveBeforeClose';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { useAuthStore } from '../store/authStore';

const messages = {
  en: {
    unsaved: 'Studio could not save the latest workspace. You are still signed in. Save copies of all open documents before leaving. Signing out without saving can lose your latest changes.',
    unavailable: 'Studio cannot store the sign-out lock. You are still signed in. Allow site storage or free up space, then try again.',
    copy: 'Save a copy of the active document',
    saved: 'The active document was saved separately. Other open documents are not included.',
    download: 'Check that the .omi download finished. It contains only the active document.',
    failed: 'The copy could not be saved. Your documents are still open.',
    discard: 'Sign out without saving',
    retry: 'Try again',
    pending: 'Signing out…',
    unconfirmed: 'The server has not confirmed sign-out. This workspace is locked, but your server session may still be active. Retry before leaving this device.',
    retryLogout: 'Retry sign-out',
  },
  hu: {
    unsaved: 'A legutóbbi módosításokat nem sikerült menteni. Ön még be van jelentkezve. Kilépés előtt mentsen másolatot minden nyitott dokumentumról. Mentés nélküli kijelentkezéskor a módosítások elveszhetnek.',
    unavailable: 'A Stúdió nem tudja tárolni a kijelentkezéshez szükséges zárolást. Ön még be van jelentkezve. Engedélyezze a helyi tárolást vagy szabadítson fel helyet, majd próbálja újra.',
    copy: 'Az aktív dokumentum másolatának mentése',
    saved: 'Az aktív dokumentumot külön fájlba mentettük. A többi nyitott dokumentum nincs benne.',
    download: 'Ellenőrizze, hogy az .omi fájl letöltése befejeződött-e. A fájl csak az aktív dokumentumot tartalmazza.',
    failed: 'Nem sikerült menteni a másolatot. A dokumentumok nyitva maradtak.',
    discard: 'Kijelentkezés mentés nélkül',
    retry: 'Újrapróbálás',
    pending: 'Kijelentkezés folyamatban…',
    unconfirmed: 'A kiszolgáló nem igazolta vissza a kijelentkezést. A munkaterület zárolva van, de a szerveren még aktív lehet a munkamenet. Mielőtt átadja az eszközt, próbálja újra a kijelentkezést.',
    retryLogout: 'Kijelentkezés újra',
  },
  de: {
    unsaved: 'Die letzten Änderungen konnten nicht gespeichert werden. Sie sind noch angemeldet. Speichern Sie Kopien aller offenen Dokumente. Beim Abmelden ohne Speichern können Änderungen verloren gehen.',
    unavailable: 'Die Abmeldesperre konnte nicht gespeichert werden. Sie sind noch angemeldet. Erlauben Sie lokalen Speicher oder geben Sie Speicherplatz frei und versuchen Sie es erneut.',
    copy: 'Kopie des aktiven Dokuments speichern',
    saved: 'Das aktive Dokument wurde separat gespeichert. Andere offene Dokumente sind nicht enthalten.',
    download: 'Prüfen Sie, ob der Download der .omi-Datei abgeschlossen ist. Sie enthält nur das aktive Dokument.',
    failed: 'Die Kopie konnte nicht gespeichert werden. Die Dokumente bleiben geöffnet.',
    discard: 'Ohne Speichern abmelden',
    retry: 'Erneut versuchen',
    pending: 'Abmeldung läuft…',
    unconfirmed: 'Der Server hat die Abmeldung nicht bestätigt. Der Arbeitsbereich ist gesperrt, aber die Sitzung auf dem Server könnte noch aktiv sein. Versuchen Sie die Abmeldung vor der Übergabe des Geräts erneut.',
    retryLogout: 'Abmeldung wiederholen',
  },
};

function useLogoutCopy() {
  const { locale } = useTranslation();
  return messages[locale === 'hu' || locale === 'de' ? locale : 'en'];
}

export function LockedWorkspace({ pending }: { pending: boolean }) {
  const { t } = useTranslation();
  const copy = useLogoutCopy();
  const logout = useAuthStore(state => state.logout);
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="locked-heading">
        <div className="auth-header"><h1 id="locked-heading">{t('auth.logout')}</h1></div>
        {pending ? <p role="status">{copy.pending}</p> : <>
          <p className="auth-error" role="alert">{copy.unconfirmed}</p>
          <button type="button" className="auth-primary-button" onClick={() => void logout()}>{copy.retryLogout}</button>
        </>}
      </section>
    </main>
  );
}

export function LogoutPrompt({ unsaved }: { unsaved: boolean }) {
  const { t } = useTranslation();
  const copy = useLogoutCopy();
  const cancel = useAuthStore(state => state.cancelLogout);
  const logout = useAuthStore(state => state.logout);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'failed' | 'download' | 'saved' | null>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const save = async () => {
    setBusy(true);
    setResult(null);
    try {
      const current = useStudioStore.getState().manuscript.id;
      const saved = await saveBeforeClose(current, { portableCopy: true });
      // One file cannot acknowledge the other open tabs or confirm a download.
      if (saved.status !== 'cancelled') setResult(saved.isCurrent() ? saved.status : 'failed');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setResult('failed');
    } finally { setBusy(false); }
  };

  return (
    <dialog ref={dialog} className="document-close-dialog" aria-labelledby="logout-heading" aria-describedby="logout-detail"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id="logout-heading">{t('auth.logout')}</h2>
      <p id="logout-detail" role="alert">{unsaved ? copy.unsaved : copy.unavailable}</p>
      {result && <p role={result === 'failed' ? 'alert' : 'status'}>{copy[result]}</p>}
      <div className="document-close-actions">
        <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
        {unsaved && <>
          <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={() => void save()}>{copy.copy}</button>
          <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={() => void logout('discard')}>{copy.discard}</button>
        </>}
        <button type="button" className="studio-menu-primary-action" disabled={busy} onClick={() => void logout()}>{copy.retry}</button>
      </div>
    </dialog>
  );
}
