import type { BlendMode } from '../services/vectorEffects';

const en = {
  title: 'Graphic effects', blend: 'Blend mode', isolate: 'Isolate blending inside group',
  blur: 'Gaussian blur', shadow: 'Drop shadow', x: 'Offset X', y: 'Offset Y',
  softness: 'Shadow blur', color: 'Shadow colour', opacity: 'Shadow opacity (%)',
  hint: 'Offsets and blur use local SVG units. Blur is the Gaussian standard deviation.',
  imported: 'This filter has a custom structure. You can keep it while adjusting the blend mode.',
  replace: 'Detach custom filter', clear: 'Clear effects', apply: 'Apply effects', cancel: 'Discard preview',
  original: 'Show original', preview: 'Effects preview', error: 'Check the values or reduce the effect size.',
  modes: {
    normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten',
    'color-dodge': 'Colour dodge', 'color-burn': 'Colour burn', 'hard-light': 'Hard light', 'soft-light': 'Soft light',
    difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Colour', luminosity: 'Luminosity',
  } satisfies Record<BlendMode, string>,
};

const hu: typeof en = {
  title: 'Grafikai effektusok', blend: 'Keverési mód', isolate: 'Keverés korlátozása a csoportra',
  blur: 'Gauss-elmosás', shadow: 'Vetett árnyék', x: 'X-eltolás', y: 'Y-eltolás',
  softness: 'Árnyék elmosása', color: 'Árnyék színe', opacity: 'Árnyék fedettsége (%)',
  hint: 'Az eltolás és az elmosás helyi SVG-egységben értendő. Az elmosás értéke a Gauss-szórás.',
  imported: 'Ez az ábra összetett szűrőt használ. A keverési mód a szűrő megtartásával is módosítható.',
  replace: 'Összetett szűrő leválasztása', clear: 'Effektusok törlése', apply: 'Effektusok alkalmazása', cancel: 'Előnézet elvetése',
  original: 'Eredeti megjelenítése', preview: 'Effektusok előnézete', error: 'Ellenőrizd az értékeket, vagy csökkentsd az effektus méretét.',
  modes: {
    normal: 'Normál', multiply: 'Szorzás', screen: 'Szendvicsnegatív', overlay: 'Átfedés', darken: 'Sötétítés', lighten: 'Világosítás',
    'color-dodge': 'Fakítás', 'color-burn': 'Színégetés', 'hard-light': 'Kemény fény', 'soft-light': 'Lágy fény',
    difference: 'Különbség', exclusion: 'Kizárás', hue: 'Színezet', saturation: 'Telítettség', color: 'Szín', luminosity: 'Fényesség',
  },
};

const de: typeof en = {
  title: 'Grafikeffekte', blend: 'Füllmethode', isolate: 'Mischung auf die Gruppe begrenzen',
  blur: 'Gaußscher Weichzeichner', shadow: 'Schlagschatten', x: 'X-Versatz', y: 'Y-Versatz',
  softness: 'Schattenweichzeichnung', color: 'Schattenfarbe', opacity: 'Schattendeckkraft (%)',
  hint: 'Versatz und Weichzeichnung in lokalen SVG-Einheiten. Der Weichzeichner verwendet die Gaußsche Standardabweichung.',
  imported: 'Dieser komplexe Filter bleibt beim Ändern der Füllmethode erhalten.',
  replace: 'Komplexen Filter lösen', clear: 'Effekte entfernen', apply: 'Effekte anwenden', cancel: 'Vorschau verwerfen',
  original: 'Original anzeigen', preview: 'Effektvorschau', error: 'Werte prüfen oder Effektgröße reduzieren.',
  modes: {
    normal: 'Normal', multiply: 'Multiplizieren', screen: 'Negativ multiplizieren', overlay: 'Ineinanderkopieren',
    darken: 'Abdunkeln', lighten: 'Aufhellen', 'color-dodge': 'Farbig abwedeln', 'color-burn': 'Farbig nachbelichten',
    'hard-light': 'Hartes Licht', 'soft-light': 'Weiches Licht', difference: 'Differenz', exclusion: 'Ausschluss',
    hue: 'Farbton', saturation: 'Sättigung', color: 'Farbe', luminosity: 'Luminanz',
  },
};

export const getVectorEffectsCopy = (locale: string) => locale === 'hu' ? hu : locale === 'de' ? de : en;
