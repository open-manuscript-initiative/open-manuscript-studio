const en = {
  hint: 'Check all images and attachments, including files kept without a current reference. You can restore them from a verified .omi package for this manuscript without changing text or revisions.',
  verified: 'All files required for a complete save are available and verified.',
  blocked: 'A complete backup needs the files listed below. Check storage access or restore them from a verified package.',
  restored: (count: number) => `Verified files restored: ${count}. Text and revision history are unchanged.`,
  temporary: 'These files are only in memory. Save a separate .omi copy before closing Studio.',
  missing: 'Missing file',
  corrupt: 'Size or checksum mismatch',
  'metadata-missing': 'Missing metadata',
  unreadable: 'Storage could not be read',
};
const hu: typeof en = {
  hint: 'Ellenőrizze az összes képet és mellékletet, azokat is, amelyekre a kézirat már nem hivatkozik. A fájlok a kézirat ellenőrzött .omi csomagjából a szöveg és az előzmények módosítása nélkül helyreállíthatók.',
  verified: 'A teljes mentéshez szükséges összes fájl elérhető és sértetlen.',
  blocked: 'A teljes mentéshez szükség van a felsorolt fájlokra. Ellenőrizze a tároló elérhetőségét, vagy állítsa vissza a fájlokat egy ellenőrzött csomagból.',
  restored: (count: number) => `Helyreállított fájlok száma: ${count}. A szöveg és a verzióelőzmények változatlanok.`,
  temporary: 'Ezek a fájlok csak a memóriában érhetők el. A Stúdió bezárása előtt mentse a kéziratot külön .omi fájlba.',
  missing: 'Hiányzó fájl',
  corrupt: 'Eltérő méret vagy ellenőrzőösszeg',
  'metadata-missing': 'Hiányzó metaadatok',
  unreadable: 'A tároló nem olvasható',
};
const de: typeof en = {
  hint: 'Prüfen Sie alle Bilder und Anhänge, auch Dateien ohne aktuellen Verweis. Sie lassen sich aus einem geprüften .omi-Paket dieses Manuskripts wiederherstellen. Text und Versionsverlauf bleiben erhalten.',
  verified: 'Alle für die vollständige Sicherung benötigten Dateien sind verfügbar und geprüft.',
  blocked: 'Für die vollständige Sicherung sind die aufgeführten Dateien erforderlich. Prüfen Sie den Speicherzugriff oder stellen Sie die Dateien aus einem geprüften Paket wieder her.',
  restored: (count: number) => `Wiederhergestellte Dateien: ${count}. Text und Versionsverlauf bleiben unverändert.`,
  temporary: 'Diese Dateien befinden sich nur im Arbeitsspeicher. Speichern Sie vor dem Schließen von Studio eine separate .omi-Kopie.',
  missing: 'Datei fehlt',
  corrupt: 'Größe oder Prüfsumme stimmt nicht überein',
  'metadata-missing': 'Metadaten fehlen',
  unreadable: 'Speicher nicht lesbar',
};

export function assetRecoveryCopy(locale: string) {
  return locale === 'hu' ? hu : locale === 'de' ? de : en;
}
