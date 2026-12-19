const en = {
  title: 'Check linked results', current: 'Up to date', checked: 'Checked',
  about: 'Review the sources before running them. Each selected code block runs once on this device.',
  choose: 'Rerun selected sources', apply: 'Apply updates', cancel: 'Cancel', skip: 'Continue without updating',
  source: 'View source', preview: 'Preview data', noData: 'No usable table data.', unsupported: 'Empty or unsupported source.',
  warning: 'Applying replaces data, including manual edits, and retains compatible formatting. No changes are made until you confirm.',
  restricted: 'Updating requires an editable manuscript and, for shared work, an active synchronized connection.',
  shared: 'Confirmed updates will be shared with everyone editing this manuscript.',
  synchronizing: 'Waiting for the shared document to synchronize…',
  unconfirmed: 'The shared update could not be confirmed. Publication paused. Check the synchronized results before trying again.',
  retry: 'Results updated. Start the publication step again to use the new data.',
  remaining: 'Some results still need review. Publication has paused.',
  failed: 'No changes applied. Deselect failed results or correct the source and try again.',
  changed: 'The manuscript or permission changed. Close this check and start again.',
  back: 'Change selection', stop: 'Stop', ready: 'Ready to update', progress: 'Running source',
};
const hu: typeof en = {
  title: 'Kapcsolt eredmények ellenőrzése', current: 'Naprakész', checked: 'Ellenőrizve',
  about: 'Futtatás előtt nézd át a forrásokat. Minden kijelölt kódblokk egyszer fut le ezen az eszközön.',
  choose: 'Kijelölt források újrafuttatása', apply: 'Frissítések alkalmazása', cancel: 'Mégse', skip: 'Folytatás frissítés nélkül',
  source: 'Forrás megtekintése', preview: 'Adatok előnézete', noData: 'Nincs feldolgozható táblázatos adat.', unsupported: 'Üres vagy nem támogatott forrás.',
  warning: 'A frissítés a kézi javításokat is felülírja, és megőrzi a kompatibilis formázást. Csak jóváhagyás után módosul a kézirat.',
  restricted: 'A frissítéshez szerkesztési jogosultság és közös munka esetén aktív, szinkronizált kapcsolat szükséges.',
  shared: 'A jóváhagyott módosításokat a kézirat többi szerkesztője is látni fogja.',
  synchronizing: 'Várakozás a közös kézirat szinkronizálására…',
  unconfirmed: 'A közös frissítést nem sikerült visszaigazolni. A publikálás megállt. Újabb próbálkozás előtt ellenőrizd a szinkronizált eredményeket.',
  retry: 'Az eredmények frissültek. Az új adatok használatához indítsd újra a publikálási műveletet.',
  remaining: 'Maradtak ellenőrzésre váró eredmények. A publikálás szünetel.',
  failed: 'A kézirat változatlan. Vedd ki a hibás elemeket a kijelölésből, vagy javítsd a kódot, majd próbáld újra.',
  changed: 'A kézirat vagy a jogosultság megváltozott. Zárd be az ablakot, majd indítsd újra az ellenőrzést.',
  back: 'Kijelölés módosítása', stop: 'Leállítás', ready: 'Frissíthető', progress: 'Forrás futtatása',
};
const de: typeof en = {
  title: 'Verknüpfte Ergebnisse prüfen', current: 'Aktuell', checked: 'Geprüft',
  about: 'Prüfen Sie die Quellen. Jeder ausgewählte Codeblock wird einmal auf diesem Gerät ausgeführt.',
  choose: 'Ausgewählte Quellen erneut ausführen', apply: 'Aktualisierungen übernehmen', cancel: 'Abbrechen', skip: 'Ohne Aktualisierung fortfahren',
  source: 'Quellcode ansehen', preview: 'Datenvorschau', noData: 'Keine verwendbaren Tabellendaten.', unsupported: 'Leere oder nicht unterstützte Quelle.',
  warning: 'Die Aktualisierung ersetzt auch manuelle Korrekturen und behält kompatible Formatierungen bei. Erst nach Bestätigung wird das Manuskript geändert.',
  restricted: 'Die Aktualisierung erfordert Bearbeitungsrechte und bei gemeinsamer Arbeit eine synchronisierte Verbindung.',
  shared: 'Bestätigte Änderungen werden für alle am Manuskript Beteiligten sichtbar.',
  synchronizing: 'Warten auf die Synchronisierung des Manuskripts…',
  unconfirmed: 'Die gemeinsame Aktualisierung wurde nicht bestätigt. Veröffentlichung angehalten. Prüfen Sie vor dem nächsten Versuch die synchronisierten Ergebnisse.',
  retry: 'Ergebnisse aktualisiert. Starten Sie den Publikationsschritt mit den neuen Daten erneut.',
  remaining: 'Weitere Ergebnisse müssen überprüft werden. Die Veröffentlichung wurde angehalten.',
  failed: 'Keine Änderungen übernommen. Heben Sie die Auswahl fehlerhafter Ergebnisse auf oder korrigieren Sie den Code.',
  changed: 'Manuskript oder Berechtigung geändert. Schließen Sie dieses Fenster und starten Sie die Prüfung erneut.',
  back: 'Auswahl ändern', stop: 'Stoppen', ready: 'Bereit zur Aktualisierung', progress: 'Quelle wird ausgeführt',
};

export function publicationResultsCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
