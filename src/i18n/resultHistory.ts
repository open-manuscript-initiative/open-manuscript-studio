const en = {
  tooLarge: 'This update is too large to synchronize. Select fewer results.',
  history: 'Result history', created: 'Created by', updated: 'Updated by', restored: 'Restored by',
  unknown: 'No editor or time recorded', restore: 'Restore this result', confirm: 'Confirm restore', cancel: 'Cancel',
  warning: 'Replace the current data for everyone, including manual edits? The source code stays unchanged.',
  pending: 'Waiting for synchronization…', done: 'Result restored.',
  changed: 'Cannot restore. Check permissions, synchronization, current data and formatting.',
  unconfirmed: 'Restore not confirmed. Check the synchronized result before trying again.',
};
const hu: typeof en = {
  tooLarge: 'A módosítás túl nagy a szinkronizáláshoz. Válassz kevesebb eredményt.',
  history: 'Eredményelőzmények', created: 'Létrehozta', updated: 'Frissítette', restored: 'Visszaállította',
  unknown: 'Nincs rögzített név és időpont', restore: 'Eredmény visszaállítása', confirm: 'Visszaállítás jóváhagyása', cancel: 'Mégse',
  warning: 'Lecseréled az aktuális adatokat a kézi javításokkal együtt mindenkinél? A forráskód változatlan marad.',
  pending: 'Várakozás a szinkronizálásra…', done: 'Az eredmény visszaállt.',
  changed: 'A visszaállítás nem végezhető el. Ellenőrizd a jogosultságot, a szinkronizálást, az adatokat és a formázást.',
  unconfirmed: 'A visszaállításról nem érkezett visszaigazolás. Újabb próbálkozás előtt ellenőrizd a szinkronizált eredményt.',
};
const de: typeof en = {
  tooLarge: 'Die Änderung ist zu groß für die Synchronisierung. Wählen Sie weniger Ergebnisse aus.',
  history: 'Ergebnisverlauf', created: 'Erstellt von', updated: 'Aktualisiert von', restored: 'Wiederhergestellt von',
  unknown: 'Name und Zeitpunkt nicht erfasst', restore: 'Ergebnis wiederherstellen', confirm: 'Wiederherstellung bestätigen', cancel: 'Abbrechen',
  warning: 'Aktuelle Daten einschließlich manueller Änderungen für alle ersetzen? Der Quellcode bleibt unverändert.',
  pending: 'Warten auf Synchronisierung…', done: 'Ergebnis wiederhergestellt.',
  changed: 'Wiederherstellung nicht möglich. Prüfen Sie Berechtigungen, Synchronisierung, Daten und Formatierung.',
  unconfirmed: 'Wiederherstellung nicht bestätigt. Prüfen Sie vor einem erneuten Versuch das synchronisierte Ergebnis.',
};
export function resultHistoryCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
