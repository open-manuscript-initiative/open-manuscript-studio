const labels = {
  en: { undo: 'Undo', redo: 'Redo' },
  hu: { undo: 'Visszavonás', redo: 'Mégis' },
  de: { undo: 'Rückgängig', redo: 'Wiederholen' },
};

export function getEditorHistoryCopy(locale: string) {
  return labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
}
