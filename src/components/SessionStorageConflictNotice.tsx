import { useSyncExternalStore } from 'react';
import { sessionStorageConflict } from '../app/lastSessionPersistence';
import { useTranslation } from '../i18n';

/** Keep the editor usable: the user must be able to export their local work
 * before reloading. Never automatically reload or take over a foreign save. */
export function SessionStorageConflictNotice() {
  const conflict = useSyncExternalStore(sessionStorageConflict.subscribe, sessionStorageConflict.getSnapshot);
  const { locale } = useTranslation();
  if (!conflict) return null;
  const message = locale.toLowerCase().startsWith('hu')
    ? 'Egy másik böngészőlap vagy alkalmazásablak módosította a helyi munkamenetet. A közös automatikus mentés ütközés miatt nem folytatható. Exportálja az itt végzett munkát új fájlba, mielőtt újratölti az alkalmazást.'
    : locale.toLowerCase().startsWith('de')
      ? 'Ein anderer Browser-Tab oder ein anderes Anwendungsfenster hat die lokale Sitzung geändert. Die gemeinsame automatische Speicherung kann wegen eines Konflikts nicht fortgesetzt werden. Exportieren Sie Ihre Arbeit in eine neue Datei, bevor Sie die Anwendung neu laden.'
      : 'Another browser tab or application window changed the local session. Shared autosave cannot continue because of a conflict. Export your work to a new file before reloading the application.';
  return <aside className="studio-session-storage-conflict" role="alert">{message}</aside>;
}
