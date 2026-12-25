const en = {
  title: 'LaTeX source', apply: 'Apply to manuscript', preview: 'Manuscript preview', import: 'Append .tex body',
  hint: 'Edit paragraphs, headings and display equations. Separate new blocks with a blank line. Keep the preamble, OMI markers and protected content unchanged. Import appends supported body content only.',
  invalid: 'Unsupported syntax or changed marker. Check the indicated block or save the source as .tex.',
  stale: 'The manuscript changed. Save your source before reopening.', unavailable: 'Focus an editable manuscript to use the linked view.',
  changes: 'Changed blocks', locked: 'Preserved blocks omitted from PDF', discard: 'Discard unapplied LaTeX edits?',
  figures: 'Attach PNG, JPEG or PDF files for this session (3 MiB total)',
  auto: 'Recompile after edits in this session', engine: 'Engine', build: 'Compile PDF', failed: 'Compilation failed. Check the source, limits and local tools.',
  previewError: 'Preview unavailable', jump: 'Show cursor page', back: 'Go to source', save: 'Save PDF',
  buildHint: 'Compile only trusted sources. Only the displayed files go to the paired local container.',
  error: 'Could not load or save this file.', reload: 'Read manuscript again', source: 'Source', tools: 'PDF and local tools',
};
const hu: typeof en = {
  title: 'LaTeX-forrás', apply: 'Alkalmazás a kéziratra', preview: 'Kézirat előnézete', import: '.tex törzsszöveg hozzáfűzése',
  hint: 'A bekezdések, címsorok és különálló képletek szerkeszthetők. Az új blokkokat üres sorral válaszd el. Hagyd érintetlenül a bevezető részt, az OMI-jelölőket és a védett tartalmat. Az import a dokumentumtörzs támogatott részeit fűzi hozzá.',
  invalid: 'Nem támogatott szintaxis vagy módosított jelölő. Ellenőrizd a jelzett blokkot, vagy mentsd a forrást .tex fájlba.',
  stale: 'A kézirat megváltozott. Újranyitás előtt mentsd a forráskódot.', unavailable: 'A kapcsolt nézethez kattints egy szerkeszthető kéziratba.',
  changes: 'Módosított blokkok', locked: 'A kéziratban megőrzött, a PDF-ből kihagyott blokkok', discard: 'Elveted a még nem alkalmazott LaTeX-módosításokat?',
  figures: 'PNG, JPEG vagy PDF csatolása erre a munkamenetre (összesen 3 MiB)',
  auto: 'Újrafordítás szerkesztés után ebben a munkamenetben', engine: 'Fordító', build: 'PDF fordítása', failed: 'A fordítás sikertelen. Ellenőrizd a forrást, a korlátokat és a helyi eszközöket.',
  previewError: 'Az előnézet nem érhető el', jump: 'A kurzor oldalára', back: 'Ugrás a forrásra', save: 'PDF mentése',
  buildHint: 'Csak megbízható forrást fordíts. A párosított helyi konténer csak a felsorolt fájlokat kapja meg.',
  error: 'A fájl megnyitása vagy mentése sikertelen.', reload: 'Kézirat újraolvasása', source: 'Forrás', tools: 'PDF és helyi eszközök',
};
const de: typeof en = {
  title: 'LaTeX-Quelltext', apply: 'Ins Manuskript übernehmen', preview: 'Manuskriptvorschau', import: '.tex-Inhalt anhängen',
  hint: 'Absätze, Überschriften und abgesetzte Formeln bearbeiten. Neue Blöcke mit einer Leerzeile trennen. Präambel, OMI-Marken und geschützte Inhalte beibehalten. Der Import hängt nur unterstützten Haupttext an.',
  invalid: 'Unbekannte Syntax oder geänderte Marke. Block prüfen oder Quelltext als .tex speichern.',
  stale: 'Das Manuskript hat sich geändert. Vor dem erneuten Öffnen den Quelltext speichern.', unavailable: 'Ein bearbeitbares Manuskript fokussieren.',
  changes: 'Geänderte Blöcke', locked: 'Erhaltene Blöcke ohne PDF-Ausgabe', discard: 'Nicht übernommene LaTeX-Änderungen verwerfen?',
  figures: 'PNG, JPEG oder PDF für diese Sitzung (insgesamt 3 MiB)',
  auto: 'Nach Änderungen in dieser Sitzung neu kompilieren', engine: 'Compiler', build: 'PDF erstellen', failed: 'Kompilierung fehlgeschlagen. Quelle, Grenzen und lokale Werkzeuge prüfen.',
  previewError: 'Vorschau nicht verfügbar', jump: 'Seite am Cursor', back: 'Zum Quelltext', save: 'PDF speichern',
  buildHint: 'Nur vertrauenswürdige Quellen kompilieren. Der gekoppelte lokale Container erhält nur die aufgeführten Dateien.',
  error: 'Datei konnte nicht geöffnet oder gespeichert werden.', reload: 'Manuskript neu lesen', source: 'Quelle', tools: 'PDF und lokale Werkzeuge',
};
export const latexCopy = (lang: string) => lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
