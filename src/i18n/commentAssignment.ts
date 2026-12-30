export function commentAssignmentCopy(locale: string) {
  switch (locale.split('-')[0]) {
    case 'hu': return {
      pending: 'Az eredeti szöveghely bizonytalan. Jelölje ki a megfelelő szöveget a megjegyzés hozzárendeléséhez.',
      attach: 'Hozzárendelés a kijelöléshez',
    };
    case 'de': return {
      pending: 'Die ursprüngliche Textstelle ist unklar. Markieren Sie den passenden Text für den Kommentar.',
      attach: 'Der Auswahl zuordnen',
    };
    default: return {
      pending: 'The original location is uncertain. Select the text this comment belongs to.',
      attach: 'Attach to selection',
    };
  }
}
