const en = {
  newProject: 'New project', project: 'Project', name: 'Project name', notes: 'Initial notes (optional)',
  description: 'Keep notes, source code and linked results in one OMI file.',
  starter: 'First code block', none: 'Start without code', sources: 'Project sources',
  edit: 'Edit source', add: 'Add source', data: 'Project details', contributors: 'Project contributors',
  closed: 'Create a study, book, journal issue or project, or open an existing document.',
  create: 'Create a study, book, journal issue or project.',
};
const hu: typeof en = {
  newProject: 'Új projekt', project: 'Projekt', name: 'Projekt neve', notes: 'Kezdő jegyzetek (nem kötelező)',
  description: 'Jegyzetek, forráskódok és kapcsolt eredmények egy OMI-fájlban.',
  starter: 'Első kódblokk', none: 'Kezdés kód nélkül', sources: 'A projekt forráskódjai',
  edit: 'Forráskód szerkesztése', add: 'Forráskód hozzáadása', data: 'A projekt adatai', contributors: 'A projekt közreműködői',
  closed: 'Hozz létre tanulmányt, kötetet, folyóiratszámot vagy projektet, vagy nyiss meg egy meglévő dokumentumot.',
  create: 'Új tanulmány, kötet, folyóiratszám vagy projekt létrehozása.',
};
const de: typeof en = {
  newProject: 'Neues Projekt', project: 'Projekt', name: 'Projektname', notes: 'Erste Notizen (optional)',
  description: 'Notizen, Quellcode und verknüpfte Ergebnisse in einer OMI-Datei.',
  starter: 'Erster Codeblock', none: 'Ohne Code beginnen', sources: 'Quellcode im Projekt',
  edit: 'Quellcode bearbeiten', add: 'Quellcode hinzufügen', data: 'Projektdaten', contributors: 'Projektmitwirkende',
  closed: 'Erstellen Sie eine Studie, einen Band, ein Heft oder ein Projekt oder öffnen Sie ein vorhandenes Dokument.',
  create: 'Studie, Band, Zeitschriftenheft oder Projekt erstellen.',
};
export function projectCopy(locale: string) {
  return locale.startsWith('hu') ? hu : locale.startsWith('de') ? de : en;
}
