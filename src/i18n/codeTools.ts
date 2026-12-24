const en = {
  setupRun: 'Set up local run', timeout: 'Stopped after 30 seconds',
  title: 'Local tools', connect: 'Connect', disconnect: 'Disconnect', key: 'Pairing key',
  setup: 'Build the local Docker image once. Start the bridge on this device and paste the key printed in its terminal. The key stays in this editor session.',
  privacy: 'Only this file and the checked files go to the local container when you run code or request LSP help. No automatic runs.',
  connected: 'Local tools connected', error: 'Check the pairing key, allowed origin, Docker image and local access.',
  files: 'Include other files', invalid: 'Check for duplicate paths, unsupported names or oversized files.',
  inspect: 'Inspect at cursor', complete: 'Use LSP on Ctrl+Space', none: 'No information at this position.',
  noServer: 'No language server registered for this language.', waiting: 'Waiting for local tools…',
  failed: 'The language server did not respond. Check the local tools installation.',
};
const hu: typeof en = {
  setupRun: 'Helyi futtatás beállítása', timeout: 'A futtatás 30 másodperc után leállt',
  title: 'Helyi eszközök', connect: 'Kapcsolódás', disconnect: 'Leválasztás', key: 'Párosítási kulcs',
  setup: 'Egyszer készítsd el a helyi Docker-képet. Indítsd el a segédprogramot ezen az eszközön, és másold be a terminálban kapott kulcsot. A kulcs a szerkesztő bezárásáig marad meg.',
  privacy: 'Futtatáskor vagy LSP-kéréskor csak az aktuális fájl és a bejelölt fájlok kerülnek a helyi konténerbe. A kód nem fut le automatikusan.',
  connected: 'A helyi eszközök csatlakoztatva', error: 'Ellenőrizd a kulcsot, az engedélyezett címet, a Docker-képet és a helyi hozzáférést.',
  files: 'További fájlok bevonása', invalid: 'Ellenőrizd az ismétlődő útvonalakat, a fájlneveket és a méretkorlátokat.',
  inspect: 'Vizsgálat a kurzornál', complete: 'LSP-kiegészítés a Ctrl+Space billentyűkkel', none: 'A kurzornál nincs további információ.',
  noServer: 'Ehhez a nyelvhez nincs beállított nyelvi szerver.', waiting: 'Várakozás a helyi eszközökre…',
  failed: 'A nyelvi szerver nem válaszolt. Ellenőrizd a helyi eszközök telepítését.',
};
const de: typeof en = {
  setupRun: 'Lokalen Lauf einrichten', timeout: 'Nach 30 Sekunden gestoppt',
  title: 'Lokale Werkzeuge', connect: 'Verbinden', disconnect: 'Trennen', key: 'Kopplungsschlüssel',
  setup: 'Docker-Image einmal lokal erstellen. Die Brücke auf diesem Gerät starten und den Schlüssel aus dem Terminal einfügen. Der Schlüssel gilt nur für diese Editorsitzung.',
  privacy: 'Nur die aktuelle und die markierten Dateien werden bei Ausführung oder LSP-Anfrage an den lokalen Container übergeben. Kein automatischer Start.',
  connected: 'Lokale Werkzeuge verbunden', error: 'Schlüssel, erlaubten Ursprung, Docker-Image und lokalen Zugriff prüfen.',
  files: 'Weitere Dateien einbeziehen', invalid: 'Pfade, Dateinamen und Größenbeschränkungen prüfen.',
  inspect: 'Am Cursor prüfen', complete: 'LSP mit Strg+Leertaste', none: 'Keine Angaben an dieser Stelle.',
  noServer: 'Für diese Sprache ist kein Sprachserver registriert.', waiting: 'Warten auf lokale Werkzeuge…',
  failed: 'Der Sprachserver antwortet nicht. Lokale Installation prüfen.',
};
export const codeTools = (lang: string) => lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
