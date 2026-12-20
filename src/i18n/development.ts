const en = {
  lines: 'Select lines for commit', history: 'File history', limited: 'Large change or mixed line endings. Commit this file as a whole.',
  partial: 'Only checked changes will be sent. The local project will stay unchanged.', staged: 'Commit preview', empty: 'No commits found.',
  signature: 'Use each name once. Remove an unused parameter with -name or append a new one with factor=1.',
  parameters: 'Reorder parameters', order: 'New order (names separated by commas)', imports: 'Sort imports', unused: 'Find unused code',
  none: 'No candidates found.', review: 'Review argument evaluation order and import side effects before applying.',
  profile: 'Profile run', duration: 'Elapsed time', memory: 'WASM memory', hot: 'Slowest functions', calls: 'Calls',
  timing: 'Measurements include instrumentation. Memory is the allocated linear memory of the guest runtime.',
  r: 'Local R subset for numeric vectors and descriptive statistics. External packages and file access are unavailable.',
};
const hu: typeof en = {
  lines: 'Sorok kiválasztása a commithoz', history: 'Fájltörténet', limited: 'Nagy eltérés vagy vegyes sorvégek. A teljes fájl menthető.',
  partial: 'Csak a kijelölt változások kerülnek fel. A helyi projekt változatlan marad.', staged: 'A commit előnézete', empty: 'Nincs korábbi commit.',
  signature: 'Minden nevet egyszer adj meg. A -név törli a nem használt paramétert, a sor végén a szorzó=1 új paramétert ad hozzá.',
  parameters: 'Paraméterek átrendezése', order: 'Új sorrend (nevek vesszővel elválasztva)', imports: 'Importok rendezése', unused: 'Nem használt kód keresése',
  none: 'Nincs találat.', review: 'Alkalmazás előtt ellenőrizd az argumentumok kiértékelési sorrendjét és az importok mellékhatásait.',
  profile: 'Teljesítménymérés', duration: 'Eltelt idő', memory: 'WASM-memória', hot: 'Leglassabb függvények', calls: 'Hívások',
  timing: 'A mérés ideje is beleszámít. A memória a vendég futtatókörnyezet által lefoglalt lineáris memória.',
  r: 'Az R helyi részhalmaza számsorokhoz és leíró statisztikákhoz. Külső csomagok és fájlműveletek nem érhetők el.',
};
const de: typeof en = {
  lines: 'Zeilen für Commit auswählen', history: 'Dateiverlauf', limited: 'Große Änderung oder gemischte Zeilenenden. Nur komplette Datei möglich.',
  partial: 'Nur ausgewählte Änderungen werden gesendet. Das lokale Projekt bleibt unverändert.', staged: 'Commit-Vorschau', empty: 'Keine Commits gefunden.',
  signature: 'Jeden Namen einmal angeben. -name entfernt einen ungenutzten Parameter. faktor=1 am Ende fügt einen hinzu.',
  parameters: 'Parameter neu anordnen', order: 'Neue Reihenfolge (Namen durch Kommas getrennt)', imports: 'Importe sortieren', unused: 'Ungenutzten Code suchen',
  none: 'Keine Treffer.', review: 'Vor dem Anwenden die Reihenfolge der Argumente und Seiteneffekte von Importen prüfen.',
  profile: 'Laufzeit messen', duration: 'Dauer', memory: 'WASM-Speicher', hot: 'Langsamste Funktionen', calls: 'Aufrufe',
  timing: 'Messaufwand enthalten. Angezeigt wird der reservierte lineare Speicher der Laufzeitumgebung.',
  r: 'Lokale R-Teilmenge für numerische Vektoren und deskriptive Statistik. Keine externen Pakete oder Dateizugriffe.',
};
export const development = (lang: string) => lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
