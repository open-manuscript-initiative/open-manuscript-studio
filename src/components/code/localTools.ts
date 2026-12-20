import { validInput, type RunInput } from './runtime/consoleInput';

export type Profile = RunInput & { title: string; entry: string; language: string };
export function readProfiles(raw: string): Profile[] {
  const values = JSON.parse(raw);
  if (!Array.isArray(values) || values.length > 16 || !values.every((p: Profile) =>
      validInput(p) && typeof p.title === 'string' && !!p.title.trim() && p.title.length <= 64 &&
      typeof p.entry === 'string' && p.entry.length <= 512 && typeof p.language === 'string' && p.language.length <= 32 &&
      p.args.every(a => !/[\r\n]/.test(a)))) throw new Error('Invalid profiles');
  return values;
}

const en = {
  profiles: 'Run profiles and console', title: 'Profile name', preset: 'Saved profile', fresh: 'New profile',
  params: 'Arguments (one per line)', input: 'Input lines', ask: 'Interactive input', answer: 'Console input',
  send: 'Send line', end: 'End input', run: 'Run in console', save: 'Save profile', remove: 'Delete profile',
  start: 'Entry file', reset: 'Clear console', output: 'Console output',
  help: 'Preview only. Saved profiles include input text on this device. Avoid secrets.',
  storage: 'Local storage unavailable, full or invalid.', limit: 'Check the entry and input limits.',
  unsupported: 'Interactive input needs WebAssembly JSPI here. Preload input lines instead.',
  history: 'Local file history', snapshot: 'Save version', restore: 'Restore to draft', discard: 'Delete version',
  choose: 'Compare saved version', empty: 'No local versions yet.', equal: 'No changes',
  past: 'Saved version', now: 'Current draft', more: 'Long comparison shortened. Review both texts below.',
  note: 'Up to 10 readable copies on this device. Manually saved copies are separate from autosave.',
  large: 'The file exceeds the 512 KiB version limit.', conflict: 'Versions changed in another window. Reopen this panel.',
};
const hu: typeof en = {
  profiles: 'Futtatási profilok és konzol', title: 'Profil neve', preset: 'Mentett profil', fresh: 'Új profil',
  params: 'Paraméterek (soronként egy)', input: 'Bemeneti sorok', ask: 'Interaktív adatbevitel', answer: 'Konzolbemenet',
  send: 'Sor küldése', end: 'Bemenet lezárása', run: 'Futtatás a konzolon', save: 'Profil mentése', remove: 'Profil törlése',
  start: 'Indítófájl', reset: 'Konzol törlése', output: 'Konzolkimenet',
  help: 'Csak előnézet. A mentett profil a bemeneti szöveget is tárolja az eszközön. Ne adj meg titkos adatot.',
  storage: 'A helyi tárhely nem érhető el, megtelt vagy hibás adatot tartalmaz.', limit: 'Ellenőrizd az indítófájlt és a bemenet méretét.',
  unsupported: 'Az interaktív bevitelhez itt WebAssembly JSPI szükséges. A bemeneti sorokat előre is megadhatod.',
  history: 'Helyi fájlelőzmények', snapshot: 'Verzió mentése', restore: 'Visszaállítás piszkozatként', discard: 'Verzió törlése',
  choose: 'Mentett verzió összehasonlítása', empty: 'Még nincs mentett helyi verzió.', equal: 'Nincs eltérés',
  past: 'Mentett verzió', now: 'Jelenlegi piszkozat', more: 'A hosszú összehasonlítás rövidítve látható. Alább mindkét szöveget átnézheted.',
  note: 'Legfeljebb 10 olvasható másolat ezen az eszközön. A kézi verziómentés az automatikus mentéstől független.',
  large: 'A fájl meghaladja a verziónkénti 512 KiB-os korlátot.', conflict: 'Másik ablakban változtak a verziók. Nyisd meg újra a panelt.',
};
const de: typeof en = {
  profiles: 'Startprofile und Konsole', title: 'Profilname', preset: 'Gespeichertes Profil', fresh: 'Neues Profil',
  params: 'Argumente (eins pro Zeile)', input: 'Eingabezeilen', ask: 'Interaktive Eingabe', answer: 'Konsoleneingabe',
  send: 'Zeile senden', end: 'Eingabe beenden', run: 'In Konsole ausführen', save: 'Profil speichern', remove: 'Profil löschen',
  start: 'Startdatei', reset: 'Konsole leeren', output: 'Konsolenausgabe',
  help: 'Nur Vorschau. Profile speichern Eingaben auf diesem Gerät. Keine Geheimnisse eingeben.',
  storage: 'Lokaler Speicher nicht verfügbar, voll oder fehlerhaft.', limit: 'Startdatei und Eingabegrenzen prüfen.',
  unsupported: 'Interaktive Eingabe benötigt hier WebAssembly JSPI. Eingabezeilen können vorab angegeben werden.',
  history: 'Lokaler Dateiverlauf', snapshot: 'Version speichern', restore: 'Als Entwurf wiederherstellen', discard: 'Version löschen',
  choose: 'Gespeicherte Version vergleichen', empty: 'Noch keine lokalen Versionen.', equal: 'Keine Änderungen',
  past: 'Gespeicherte Version', now: 'Aktueller Entwurf', more: 'Vergleich gekürzt. Beide Texte stehen unten.',
  note: 'Bis zu 10 lesbare Kopien auf diesem Gerät. Manuelle Versionen sind unabhängig von der automatischen Speicherung.',
  large: 'Die Datei überschreitet das Limit von 512 KiB.', conflict: 'Versionen in einem anderen Fenster geändert. Bereich erneut öffnen.',
};
export const toolCopy = (lang: string) => lang === 'hu' ? hu : lang === 'de' ? de : en;
