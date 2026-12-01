import { useSyncExternalStore } from 'react';
import { sessionStorageConflict, sessionStorageSaveFailure } from '../app/lastSessionPersistence';
import { useTranslation } from '../i18n';

/** Keep the editor usable: the user must be able to export their local work
 * before reloading. Never automatically reload or take over a foreign save. */
export function SessionStorageConflictNotice() {
  const conflict = useSyncExternalStore(sessionStorageConflict.subscribe, sessionStorageConflict.getSnapshot);
  const failed = useSyncExternalStore(sessionStorageSaveFailure.subscribe, sessionStorageSaveFailure.getSnapshot);
  const { locale } = useTranslation();
  if (!conflict && !failed) return null;
  const message = !conflict ? (locale.toLowerCase().startsWith('hu')
    ? 'A helyi munkamenet mentése sikertelen. A szerkesztett kézirat a memóriában marad. Exportálja új fájlba, mielőtt bezárja vagy újratölti az alkalmazást.'
    : locale.toLowerCase().startsWith('de')
      ? 'Die lokale Sitzung konnte nicht gespeichert werden. Das bearbeitete Manuskript bleibt im Arbeitsspeicher. Exportieren Sie es in eine neue Datei, bevor Sie die Anwendung schließen oder neu laden.'
      : 'Local session saving failed. The edited manuscript remains in memory. Export it to a new file before closing or reloading the application.') : locale.toLowerCase().startsWith('hu')
    ? 'Egy másik böngészőlap vagy alkalmazásablak módosította a helyi munkamenetet. A közös automatikus mentés ütközés miatt nem folytatható. Exportálja az itt végzett munkát új fájlba, mielőtt újratölti az alkalmazást.'
    : locale.toLowerCase().startsWith('de')
      ? 'Ein anderer Browser-Tab oder ein anderes Anwendungsfenster hat die lokale Sitzung geändert. Die gemeinsame automatische Speicherung kann wegen eines Konflikts nicht fortgesetzt werden. Exportieren Sie Ihre Arbeit in eine neue Datei, bevor Sie die Anwendung neu laden.'
      : 'Another browser tab or application window changed the local session. Shared autosave cannot continue because of a conflict. Export your work to a new file before reloading the application.';
  return <aside className="studio-session-storage-conflict" role="alert">{message}</aside>;
}
