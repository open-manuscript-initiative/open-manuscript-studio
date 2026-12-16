const en = {
  title: 'Choose PDF page', page: 'PDF page', open: 'Open selected page', browse: 'Browse PDF',
  previous: 'Previous PDF page', next: 'Next PDF page', relink: 'Relink original PDF',
  help: 'Choose the position in the PDF. You can enter the archival shelfmark and folio separately.',
  privacy: 'Only the chosen page image can be kept locally. Keep the original PDF separately.',
  pdfSize: 'The PDF exceeds 256 MiB.', pdfLocked: 'This PDF requires a password or restricts copying.',
  pdfInvalid: 'Could not open this PDF. Check the original file.',
  pdfRender: 'Could not render this page. Try another page or an image file.',
  pdfTimeout: 'PDF processing timed out. Try opening the file again.',
  pdfLimit: 'The PDF or project page limit was reached.', mismatch: 'The PDF does not match the saved original.',
  range: 'Enter a page number within the document.',
};
const hu: typeof en = {
  title: 'PDF-oldal kiválasztása', page: 'PDF-oldal', open: 'Kijelölt oldal megnyitása', browse: 'PDF lapozása',
  previous: 'Előző PDF-oldal', next: 'Következő PDF-oldal', relink: 'Eredeti PDF társítása',
  help: 'A fájlon belüli oldalszámot válaszd ki. A levéltári jelzetet és a fóliószámot külön adhatod meg.',
  privacy: 'Csak a kiválasztott oldal képe őrizhető meg helyben. Az eredeti PDF-et külön tartsd meg.',
  pdfSize: 'A PDF mérete meghaladja a 256 MiB-ot.', pdfLocked: 'A PDF jelszót kér, vagy a másolás korlátozott.',
  pdfInvalid: 'A PDF nem nyitható meg. Ellenőrizd az eredeti fájlt.',
  pdfRender: 'Az oldal képe nem készíthető el. Próbálj másik oldalt vagy képfájlt választani.',
  pdfTimeout: 'A PDF feldolgozása túllépte az időkorlátot. Nyisd meg újra a fájlt.',
  pdfLimit: 'Elérted a PDF vagy a projekt oldalszámkorlátját.', mismatch: 'A PDF nem egyezik a mentett eredetivel.',
  range: 'Adj meg egy érvényes oldalszámot a dokumentumon belül.',
};
const de: typeof en = {
  title: 'PDF-Seite auswählen', page: 'PDF-Seite', open: 'Ausgewählte Seite öffnen', browse: 'PDF durchblättern',
  previous: 'Vorherige PDF-Seite', next: 'Nächste PDF-Seite', relink: 'Original-PDF zuordnen',
  help: 'Die Seitenposition in der PDF-Datei wählen. Signatur und Blattnummer können separat eingetragen werden.',
  privacy: 'Nur das Bild der ausgewählten Seite kann lokal gespeichert werden. Original-PDF separat aufbewahren.',
  pdfSize: 'Die PDF-Datei ist größer als 256 MiB.', pdfLocked: 'Die PDF-Datei erfordert ein Passwort oder schränkt das Kopieren ein.',
  pdfInvalid: 'PDF-Datei konnte nicht geöffnet werden. Originaldatei prüfen.',
  pdfRender: 'Diese Seite konnte nicht dargestellt werden. Eine andere Seite oder Bilddatei wählen.',
  pdfTimeout: 'Zeitüberschreitung beim Verarbeiten der PDF-Datei. Datei erneut öffnen.',
  pdfLimit: 'Seitenlimit der PDF-Datei oder des Projekts erreicht.', mismatch: 'Die PDF-Datei stimmt nicht mit dem Original überein.',
  range: 'Eine gültige Seitenzahl innerhalb des Dokuments eingeben.',
};
export const pdfCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
