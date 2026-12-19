import type { Rule } from '../components/code/checks/protocol';

const en = {
  title: 'Code checks', auto: 'Check automatically', run: 'Check now', close: 'Close code checks',
  checking: 'Checking…', ready: 'No issues found', off: 'Checks off', empty: 'No code yet',
  basic: 'Basic checks', basicHint: 'Only merge markers and hidden text direction controls are checked for this language.',
  hint: 'Local syntax checks without running code. F8 goes to the next issue. Shift+F8 goes back.',
  limit: 'Checks support up to 256 KiB of UTF-8 text.', unavailable: 'Check unavailable. Try again.',
  truncated: 'Showing the first 50 findings.', error: 'Error', warning: 'Warning', errors: 'Errors', warnings: 'Warnings',
  lua: 'Lua 5.3 syntax. Lua 5.4 attributes may be flagged.', sql: 'SQLite syntax. Database objects and runtime compatibility are not checked.',
  rules: {
    syntax: 'Unexpected syntax. Check this token and the preceding expression.',
    incomplete: 'Incomplete statement at the end of the file.', expression: 'An expression is missing here.',
    string: 'Check the closing quote of the string.', colon: 'Add a colon before the Python block.',
    indent: 'Indent the body of this block.', closing: 'Check for a missing closing bracket or brace.',
    end: 'Close the Lua block with end.', tag: 'Check the missing or mismatched closing tag.',
    comma: 'Remove the trailing comma in JSON.', json: 'Invalid JSON value or escape sequence.',
    sqlColumns: 'Specify a column or expression between SELECT and FROM.',
    redeclared: 'This name is already declared in the same scope.', returnOutside: 'Use return inside a function.',
    semicolon: 'Separate these statements with a semicolon.', conflict: 'Possible unresolved merge conflict.',
    duplicateKey: 'Duplicate JSON key. A later value can replace the earlier one.',
    direction: 'Invisible text direction control. Check the displayed order of the code.',
    debugger: 'Check whether this debugger statement should remain.',
  } satisfies Record<Rule, string>,
};
const hu: typeof en = {
  title: 'Kódellenőrzés', auto: 'Automatikus ellenőrzés', run: 'Ellenőrzés most', close: 'Kódellenőrzés bezárása',
  checking: 'Ellenőrzés…', ready: 'Nincs találat', off: 'Ellenőrzés kikapcsolva', empty: 'Még nincs kód',
  basic: 'Alapellenőrzés', basicHint: 'Ennél a nyelvnél csak az összefésülési ütközések jeleit és a rejtett írásirány-vezérlőket keressük.',
  hint: 'Helyi szintaktikai ellenőrzés futtatás nélkül. Az F8 a következő, a Shift+F8 az előző találathoz ugrik.',
  limit: 'Legfeljebb 256 KiB méretű UTF-8 szöveg ellenőrizhető.', unavailable: 'Az ellenőrzés nem sikerült. Próbáld újra.',
  truncated: 'Az első 50 találat látható.', error: 'Hiba', warning: 'Figyelmeztetés', errors: 'Hibák', warnings: 'Figyelmeztetések',
  lua: 'Lua 5.3 szerinti ellenőrzés. A Lua 5.4 attribútumai hibajelzést kaphatnak.', sql: 'SQLite-szintaxis. Az adatbázis objektumait és a futtatóverzióval való egyezést külön kell ellenőrizni.',
  rules: {
    syntax: 'Szintaktikai hiba. Ellenőrizd a jelölt részt és az előtte álló kifejezést.',
    incomplete: 'Befejezetlen utasítás a fájl végén.', expression: 'Itt hiányzik egy kifejezés.',
    string: 'Ellenőrizd a szöveg záró idézőjelét.', colon: 'Tegyél kettőspontot a Python-blokk elé.',
    indent: 'Húzd beljebb a blokk utasításait.', closing: 'Ellenőrizd, hogy minden zárójelnek megvan-e a párja.',
    end: 'Zárd le a Lua-blokkot az end kulcsszóval.', tag: 'A záró címke hiányzik vagy eltér a nyitó címkétől.',
    comma: 'Töröld a JSON utolsó eleme utáni vesszőt.', json: 'Érvénytelen JSON-érték vagy vezérlőjelsorozat.',
    sqlColumns: 'Adj meg egy oszlopot vagy kifejezést a SELECT és a FROM között.',
    redeclared: 'Ez a név már foglalt ebben a hatókörben.', returnOutside: 'A return utasítást függvényen belül használd.',
    semicolon: 'Válaszd el pontosvesszővel az utasításokat.', conflict: 'Az összefésülés után feloldatlan ütközés maradhatott.',
    duplicateKey: 'Ismétlődő JSON-kulcs. A későbbi érték felülírhatja a korábbit.',
    direction: 'Láthatatlan írásirány-vezérlő karakter. Ellenőrizd a kód megjelenítési sorrendjét.',
    debugger: 'Ellenőrizd, hogy szükség van-e még a debugger utasításra.',
  },
};
const de: typeof en = {
  title: 'Codeprüfung', auto: 'Automatisch prüfen', run: 'Jetzt prüfen', close: 'Codeprüfung schließen',
  checking: 'Prüfung läuft…', ready: 'Keine Auffälligkeiten', off: 'Prüfung aus', empty: 'Noch kein Code',
  basic: 'Basisprüfung', basicHint: 'Für diese Sprache werden nur Konfliktmarkierungen und unsichtbare Steuerzeichen für die Schreibrichtung geprüft.',
  hint: 'Lokale Syntaxprüfung ohne Ausführung. F8 springt zum nächsten Treffer, Umschalt+F8 zum vorherigen.',
  limit: 'Prüfung bis 256 KiB UTF-8-Text.', unavailable: 'Prüfung fehlgeschlagen. Bitte erneut versuchen.',
  truncated: 'Die ersten 50 Treffer werden angezeigt.', error: 'Fehler', warning: 'Warnung', errors: 'Fehler', warnings: 'Warnungen',
  lua: 'Lua-5.3-Syntax. Attribute aus Lua 5.4 können markiert werden.', sql: 'SQLite-Syntax. Datenbankobjekte und Laufzeitkompatibilität werden nicht geprüft.',
  rules: {
    syntax: 'Syntaxfehler. Markierte Stelle und vorherigen Ausdruck prüfen.',
    incomplete: 'Unvollständige Anweisung am Dateiende.', expression: 'Hier fehlt ein Ausdruck.',
    string: 'Schließendes Anführungszeichen prüfen.', colon: 'Vor dem Python-Block einen Doppelpunkt einfügen.',
    indent: 'Anweisungen im Block einrücken.', closing: 'Prüfen, ob eine schließende Klammer fehlt.',
    end: 'Lua-Block mit end schließen.', tag: 'Schließendes Tag fehlt oder passt nicht.',
    comma: 'Komma nach dem letzten JSON-Element entfernen.', json: 'Ungültiger JSON-Wert oder ungültige Escape-Sequenz.',
    sqlColumns: 'Spalte oder Ausdruck zwischen SELECT und FROM angeben.',
    redeclared: 'Name im selben Gültigkeitsbereich bereits deklariert.', returnOutside: 'return innerhalb einer Funktion verwenden.',
    semicolon: 'Anweisungen mit Semikolon trennen.', conflict: 'Möglicher ungelöster Zusammenführungskonflikt.',
    duplicateKey: 'Doppelter JSON-Schlüssel. Der spätere Wert kann den früheren ersetzen.',
    direction: 'Unsichtbares Steuerzeichen für die Schreibrichtung. Reihenfolge prüfen.',
    debugger: 'Prüfen, ob die debugger-Anweisung noch benötigt wird.',
  },
};
export function checkCopy(lang: string) {
  return lang === 'hu' ? hu : lang === 'de' ? de : en;
}
