const en = {
  left: 'Rotate left 90°', right: 'Rotate right 90°', reset: 'Reset rotation', angle: 'Page rotation',
  clear: 'Remove empty line frames', confirm: 'Remove all empty line frames on this page? Lines with text will be kept.',
  hint: 'If old frames block line detection, remove the empty ones and detect lines again.',
};
const hu: typeof en = {
  left: 'Forgatás balra 90°-kal', right: 'Forgatás jobbra 90°-kal', reset: 'Eredeti állás', angle: 'Lap elforgatása',
  clear: 'Üres sorkeretek törlése', confirm: 'Törlöd a lap összes üres sorkeretét? A szöveget tartalmazó sorok megmaradnak.',
  hint: 'Ha a korábbi keretek akadályozzák a sorkeresést, töröld az üres sorkereteket, majd keress újra.',
};
const de: typeof en = {
  left: '90° nach links drehen', right: '90° nach rechts drehen', reset: 'Drehung zurücksetzen', angle: 'Seitendrehung',
  clear: 'Leere Zeilenrahmen entfernen', confirm: 'Alle leeren Zeilenrahmen dieser Seite entfernen? Zeilen mit Text bleiben erhalten.',
  hint: 'Wenn alte Rahmen die Erkennung behindern, leere Rahmen entfernen und Zeilen erneut erkennen.',
};
export const rotationCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
