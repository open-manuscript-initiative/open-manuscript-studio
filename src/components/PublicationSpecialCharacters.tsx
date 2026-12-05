import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { SupportedLocale } from '../i18n/types';
import { publicationCharacterGroups, publicationCodePointLabel, publicationUnicodeCharacter } from '../model/publicationUnicodeCharacters';

const labels: Record<string, readonly string[]> = {
  en: ['Special characters', 'Punctuation', 'Spaces', 'Scientific symbols', 'Unicode code point', 'Insert character', 'Invalid or unsupported code point.'],
  hu: ['Különleges karakterek', 'Írásjelek', 'Szóközök', 'Tudományos jelek', 'Unicode-kódpont', 'Karakter beszúrása', 'Érvénytelen vagy nem támogatott kódpont.'],
  de: ['Sonderzeichen', 'Satzzeichen', 'Leerzeichen', 'Wissenschaftliche Zeichen', 'Unicode-Codepunkt', 'Zeichen einfügen', 'Ungültiger oder nicht unterstützter Codepunkt.'],
  fr: ['Caractères spéciaux', 'Ponctuation', 'Espaces', 'Symboles scientifiques', 'Point de code Unicode', 'Insérer le caractère', 'Point de code non valide ou non pris en charge.'],
  it: ['Caratteri speciali', 'Punteggiatura', 'Spazi', 'Simboli scientifici', 'Punto di codice Unicode', 'Inserisci carattere', 'Punto di codice non valido o non supportato.'],
  es: ['Caracteres especiales', 'Puntuación', 'Espacios', 'Símbolos científicos', 'Punto de código Unicode', 'Insertar carácter', 'Punto de código no válido o no admitido.'],
  nl: ['Speciale tekens', 'Interpunctie', 'Spaties', 'Wetenschappelijke symbolen', 'Unicode-codepunt', 'Teken invoegen', 'Ongeldig of niet-ondersteund codepunt.'],
  pl: ['Znaki specjalne', 'Interpunkcja', 'Spacje', 'Symbole naukowe', 'Punkt kodowy Unicode', 'Wstaw znak', 'Nieprawidłowy lub nieobsługiwany punkt kodowy.'],
  cs: ['Speciální znaky', 'Interpunkce', 'Mezery', 'Vědecké symboly', 'Kódový bod Unicode', 'Vložit znak', 'Neplatný nebo nepodporovaný kódový bod.'],
  et: ['Erimärgid', 'Kirjavahemärgid', 'Tühikud', 'Teadussümbolid', 'Unicode’i koodipunkt', 'Lisa märk', 'Vigane või toetamata koodipunkt.'],
  da: ['Specialtegn', 'Tegnsætning', 'Mellemrum', 'Videnskabelige symboler', 'Unicode-kodepunkt', 'Indsæt tegn', 'Ugyldigt eller ikke-understøttet kodepunkt.'],
  el: ['Ειδικοί χαρακτήρες', 'Σημεία στίξης', 'Διαστήματα', 'Επιστημονικά σύμβολα', 'Σημείο κώδικα Unicode', 'Εισαγωγή χαρακτήρα', 'Μη έγκυρο ή μη υποστηριζόμενο σημείο κώδικα.'],
  fi: ['Erikoismerkit', 'Välimerkit', 'Välilyönnit', 'Tieteelliset merkit', 'Unicode-koodipiste', 'Lisää merkki', 'Virheellinen tai ei-tuettu koodipiste.'],
};

export function PublicationSpecialCharacters({ editor, locale }: { editor: Editor; locale: SupportedLocale }) {
  const copy = labels[locale] ?? labels.en!;
  const [input, setInput] = useState('');
  const [error, setError] = useState(false);
  function insert(value: string) {
    if (editor.isDestroyed || !editor.isEditable) return;
    // Use a ProseMirror text transaction instead of parsing HTML. Preserve
    // stored marks and replace only the current text selection.
    editor.chain().focus(undefined, { scrollIntoView: false }).command(({ tr, dispatch }) => {
      if (dispatch) tr.insertText(value);
      return true;
    }).run();
    setError(false);
  }
  return <section className="publication-special-characters" aria-label={copy[0]}>
    {publicationCharacterGroups.map((group, index) => <fieldset key={group.id}>
      <legend>{copy[index + 1]}</legend>
      <div className="publication-character-grid">
        {group.codes.map(code => <button key={code} type="button" aria-label={publicationCodePointLabel(code)}
          title={publicationCodePointLabel(code)} onMouseDown={event => event.preventDefault()} onClick={() => insert(String.fromCodePoint(code))}>
          {group.id === 'spacing' ? <span className="publication-space-symbol">[{String.fromCodePoint(code)}]</span> : String.fromCodePoint(code)}
          <small>{publicationCodePointLabel(code)}</small>
        </button>)}
      </div>
    </fieldset>)}
    <div className="publication-character-custom">
      <label>{copy[4]}<input value={input} placeholder="U+2014" maxLength={8} onChange={event => { setInput(event.target.value); setError(false); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); const value = publicationUnicodeCharacter(input); if (value) insert(value); else setError(true); } }} /></label>
      <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => { const value = publicationUnicodeCharacter(input); if (value) insert(value); else setError(true); }}>{copy[5]}</button>
    </div>
    {error ? <small role="alert">{copy[6]}</small> : null}
  </section>;
}
export function publicationSpecialCharactersLabel(locale: SupportedLocale): string {
  return (labels[locale] ?? labels.en!)[0]!;
}
