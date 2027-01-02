const en = {
  title: 'Interactive terminal', short: 'Terminal', start: 'Start Bash', stop: 'Stop terminal',
  hide: 'Hide terminal', clear: 'Clear scrollback', interrupt: 'Interrupt (Ctrl+C)', expand: 'Expand terminal', restore: 'Restore size',
  starting: 'Starting…', running: 'Running', closed: 'Session ended', failed: 'Connection lost or session expired. Check local tools and start again.',
  setup: 'Connect local tools to start Bash. Use the current Docker image and bridge on this device.',
  help: 'Bash works offline on a copy of the listed files. Changes left only in the terminal are lost when the session ends.',
  files: 'Files at startup', paste: 'Pasting multiple lines may run commands immediately. Continue?',
  limits: 'The session ends after 20 minutes without input or after 4 hours in total.',
};
const hu: typeof en = {
  title: 'Interaktív terminál', short: 'Terminál', start: 'Bash indítása', stop: 'Terminál leállítása',
  hide: 'Terminál elrejtése', clear: 'Előzmények törlése', interrupt: 'Megszakítás (Ctrl+C)', expand: 'Terminál nagyítása', restore: 'Eredeti méret',
  starting: 'Indítás…', running: 'Fut', closed: 'A munkamenet véget ért', failed: 'Megszakadt a kapcsolat vagy lejárt a munkamenet. Ellenőrizd a helyi eszközöket, majd indítsd újra a terminált.',
  setup: 'A Bash indításához csatlakoztasd a helyi eszközöket. Ezen a gépen a friss Docker-képet és a hozzá tartozó hidat használd.',
  help: 'A Bash hálózati kapcsolat nélkül, a felsorolt fájlok másolatával dolgozik. A csak a terminálban tárolt változtatások a munkamenet végén elvesznek.',
  files: 'Induláskor átmásolt fájlok', paste: 'Több sor beillesztése azonnal parancsokat futtathat. Folytatod?',
  limits: 'A munkamenet 20 percnyi beviteli szünet után, de legkésőbb 4 óra elteltével véget ér.',
};
const de: typeof en = {
  title: 'Interaktives Terminal', short: 'Terminal', start: 'Bash starten', stop: 'Terminal beenden',
  hide: 'Terminal ausblenden', clear: 'Puffer löschen', interrupt: 'Unterbrechen (Strg+C)', expand: 'Terminal vergrößern', restore: 'Größe zurücksetzen',
  starting: 'Startet…', running: 'Aktiv', closed: 'Sitzung beendet', failed: 'Verbindung verloren oder Sitzung abgelaufen. Lokale Werkzeuge prüfen und neu starten.',
  setup: 'Zum Starten von Bash lokale Werkzeuge verbinden. Aktuelles Docker-Image und zugehörige Bridge auf diesem Gerät verwenden.',
  help: 'Bash arbeitet offline mit Kopien der aufgeführten Dateien. Nur im Terminal gespeicherte Änderungen gehen am Ende der Sitzung verloren.',
  files: 'Dateien beim Start', paste: 'Mehrzeiliges Einfügen kann Befehle sofort ausführen. Fortfahren?',
  limits: 'Die Sitzung endet nach 20 Minuten ohne Eingabe oder nach insgesamt 4 Stunden.',
};
export const terminalCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
