# SVG és PDF vektorhűségi referencia

A referencia a [#1504-es fejlesztés](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1504)
és a [képszerkesztési útmutató](../image-editing.hu.md) állításait vizsgálja.
Ugyanannak a kéziratnak a valódi böngészős, helyi és nyomdai PDF-kimenetét
ellenőrzi. Az eredmény két külön kérdésre válaszol: megmaradtak-e a vektoros
PDF-objektumok, és megfelelő-e a kirenderelt kép.

A raszteresedett, de szemre helyes maszk ezért nem kap teljes vektorhűségi
`pass` eredményt. Egy hiányzó feldolgozó, ICC-profil, PDF vagy referencia sem
minősül sikeres vizsgálatnak.

## Referencia-kézirat

A `tests/fixtures/pdf-vector-fidelity/` könyvtár tartalmazza:

- a Stúdióban visszanyitható `manuscript.omi` munkacsomagot és a hordozható
  `manuscript.omi.json` kéziratot;
- a kilenc különálló tesztoldal eredeti és szerkesztett SVG-jét;
- a valódi statikus OTF/CFF-tesztfontot, licencét és forrásmegjelölését;
- a három tényleges exportfüggvényből készített, önálló HTML-forrást;
- a `manifest.json` fájlt az oldalakkal, SHA-256-azonosítókkal, az ábrák pontos
  helyével, az objektumkövetelményekkel és 30 célzott képpontpróbával;
- a részletes `README.hu.md` útmutatót.

Az A4-es oldalak mindegyikén egy 160 × 192 mm-es ábra szerepel. Nincs olyan
fejléc, cím vagy képaláírás, amely a betűkontúrpróbába szövegrajzolást keverne.
Az eredeti és az aktuális állapot külön asset, a konténer az előzményeket is
megőrzi. A generátor a Stúdió saját parserével és konténerellenőrzőjével
ellenőrzi a visszaolvashatóságot.

| Oldal | Eset | Fő követelmény |
| --- | --- | --- |
| 1 | Szerkesztett OTF-betűkontúrok | Festett görbék; nincs szövegrajzolás vagy képi helyettesítés; megmaradó betűnyílások és módosított kontúr |
| 2 | Bézier-görbék és ellipszisív | Megfestett görbeszakaszok, helyes csomópontok és rajz |
| 3 | Páros-páratlan vágógörbe | Tényleges clipping és a belső nyílás megőrzése |
| 4 | Alfamaszk | Alkalmazott soft mask; teljes, részleges és nulla fedés |
| 5 | Luminanciamaszk | A maszk működése és vektoros reprezentációja külön-külön |
| 6 | Csoportos átlátszóság | Élő átlátszósági állapot és csoport; helyes átfedés |
| 7 | Lineáris színátmenet | Ténylegesen használt `ShadingType 2` |
| 8 | Sugárirányú színátmenet | Ténylegesen használt `ShadingType 3` |
| 9 | Luminanciamaszk és színátmenet | Maszk és shading együtt, rejtett raszteresedés nélkül |

A font szintetikus, licencezett ellenőrzőpéldány. Valódi OpenType-kontúrokat
használ a Stúdió saját körvonalazó kernelén keresztül; nem igazol minden
felhasználói fontot, változó fontot vagy összetett írásrendszert.

## Telepítés és futtatás

Node 24, a repó `npm ci` függőségei, Python 3.12 vagy újabb és Poppler szükséges. A Python
tesztfüggőségek külön környezetbe telepíthetők. A képi oracle a
CVE-2026-137940 miatt már nem használ Pillow-t: csak a Chromium és Poppler
korlátozott méretű, 8 bites RGB/RGBA PNG-kimenetét olvassa a PyPNG-vel, a
pixelműveleteket NumPy végzi. A Lanczos-3 átméretezés, a kétpixeles
geometriai tolerancia és a színküszöbértékek változatlanok. Ez a
módosítás nem érinti a nyomdai színkonverzió külön Pillow/LittleCMS
függőségét:

```bash
python3 -m venv .venv-pdf-vector
.venv-pdf-vector/bin/python -m pip install -r scripts/pdf-vector-fidelity/requirements.txt
export PDF_VECTOR_PYTHON="$PWD/.venv-pdf-vector/bin/python"
```

Az egységtesztekhez a `python3` parancsnak ezt a környezetet kell használnia
(például a virtuális környezet aktiválásával). A futtató a
`PDF_VECTOR_PYTHON` változót közvetlenül is támogatja.

```bash
npm run fixture:pdf-vector
npm run test:pdf-vector:unit
npx --no-install playwright install chromium
npm run test:pdf-vector -- --routes browser
```

A helyi PDF-útvonal a Stúdió tényleges `renderVivliostylePdfLocally`
függvényét és a **11.0.4-es Vivliostyle CLI-t** használja. A `VIVLIOSTYLE_BIN`
vagy az abszolút `VIVLIOSTYLE_CLI_JS` állíthatja be az elérési útját.
A `PDF_VECTOR_BROWSER_EXECUTABLE` egy már telepített Chromiumot választhat;
a `VIVLIOSTYLE_EXECUTABLE_BROWSER` külön rögzítheti a helyi motor böngészőjét.

```bash
export VIVLIOSTYLE_BIN=/absolute/path/to/vivliostyle
npm run test:pdf-vector -- --routes browser,local
```

A nyomdai útvonalhoz a Stúdió követelményeinek megfelelő Ghostscript, a
szükséges CMap-erőforrások, Python/pypdf, valamint **kifejezetten megadott,
SHA-256-tal rögzített** nyomtatói CMYK ICC-profil szükséges. A futtató nem
választ helyette más profilt vagy távoli kiszolgálót.

```bash
export PRINT_ICC_PRINTER_CMYK=/absolute/path/to/printer-cmyk.icc
export PRINT_ICC_PRINTER_CMYK_SHA256=the_verified_64_character_sha256
npm run test:pdf-vector
```

A referencia stíluslapjában szereplő FOGRA51-cél és a futtató
`printer-cmyk` tesztbeállítása külön dolog: az utóbbi az adott környezetben
kifejezetten telepített profilt használja. A jelentés rögzíti a tényleges
beállításokat és ICC-azonosítót. Egy általános CMYK-profillal végzett próba
nem bizonyítja a FOGRA51-színhelyességet.

A régi, átlátszóságot lapító cél külön diagnosztikai kapcsolóval kérhető:

```bash
npm run test:pdf-vector -- --include-pdfx1a
```

Itt ugyanazt a **vektoros reprezentáció megőrzését** mérjük. A PDF/X-1a
miatti elvárt lapítás ettől még vektorhűségi `fail`: ez nem egyenlő a
PDF/X-1a szabványosságának hibájával. A kapcsoló nem lazítja az SVG-ből
levezetett követelményeket, és nem rejt el ismert veszteséget.

## A PDF belső vizsgálata

Az önálló ellenőrző meglévő PDF-re is futtatható:

```bash
python3 scripts/pdf-vector-fidelity/inspect_pdf.py actual.pdf \
  --manifest tests/fixtures/pdf-vector-fidelity/manifest.json \
  --output actual.objects.json --require-verified
```

A pypdf `ContentStream` parserével dekódolja a streamműveleteket. Az oldalról
indulva a valóban meghívott Form XObjectokat, patternöket, shadingeket,
ExtGState- és soft-mask csoportokat, valamint a képek saját maszkjait járja be.
A nem használt resource és a `n` művelettel eldobott görbe nem bizonyít
kirajzolt vektort. A betűkontúrnál a tényleges `Tj`/`TJ` és más szövegrajzoló
művelet számít; egy font-erőforrás puszta jelenléte nem.

Az alfamaszk és a csoportátlátszóság esetén az alkalmazott tört alfaértékek
pontos készlete is követelmény: `opacity_values: [0.5]`, 1e-6 numerikus
toleranciával. A nem használt 0.5-ös állapot, illetve a helyes 0.5 mellett
ténylegesen megfestett hibás 0.9 sem teljesíti ezt az ellenőrzést.

Ellenőrzi a pontos oldalszámot, a TrimBox méretét és az effektív PDF-verziót.
Élő átlátszósághoz legalább PDF 1.4, deklarált PDF/X-4-hez legalább PDF 1.6
szükséges. A Catalog `/Version` szabályos felülbírálását is figyelembe veszi.
Ezek célzott szerkezeti minimumok, nem teljes ISO PDF/X-hitelesítés.

A JSON tartalmazza a PDF SHA-256-azonosítóját, az eszközverziókat, a
felhasznált objektumhivatkozásokat, a hívási útvonalakat, a műveletszámlálókat
és az egyes elvárások ténylegesen megfigyelt értékét. Feldolgozhatatlan
objektum vagy elért komplexitáskorlát esetén a megfelelő eredmény
`unverified`, nem sikeres.

## Képi ellenőrzés és hibás kontrollok

A közvetlen SVG-képet a Chromium rajzolja ki, a PDF-et ettől külön a Poppler.
A geometriai összevetés 2 pixeles élillesztési toleranciát és legfeljebb
2% meg nem egyező festett területet enged. A globális tolerancia mellett
kötelezők a célzott szemantikus próbák: a betű belső nyílása, a módosított
kontúrpont, a maszk áteresztő/áttetsző/eltakaró része és a csoportátfedés.

A böngészős/helyi RGB-megjelenítésnél külön színeltérés-korlát is van.
A nyomdai CMYK-kimenetnél a geometria és a fehér ellenpróbák értékelhetők;
a teljes színhűség `unverified` marad. Nem állítunk kalibrált színhelyességet
egy RGB-képernyőképből.

Az ellenőrző saját negatív kontrolljai között van raszterre cserélt ábra,
eldobott görbe, nem használt shading, hiányzó maszk, nem beágyazott font,
túl alacsony PDF-verzió, plusz üres oldal, üres referencia és kitöltött
betűnyílás. Egy kis, tolerancián belüli betűnyílás-hibát is a célzott próba
fog meg, és az a CMYK-ágon is sikertelen geometriának számít.

Minden futás friss referenciaképekkel és ellenőrzési fájlokkal indul. A
kimaradt útvonalak eleve `unverified` sorral szerepelnek. A megszakadt
mérés `running` állapotú marad; korábbi sikeres PDF vagy PNG nem teheti
sikeressé az új futást.

## Nyomdai ellenpróba

A 2026. december 15-i fejlesztői mérésben a kézirat, az SVG-források és a
mintapontok változatlanok. A nyomtatási másolat az 5. és 9. oldal egyszerű
szürkeárnyalatos maszkját alfamaszkra képezi. A nyomdai feldolgozó a 7–9.
oldal színátmeneteit az ellenőrzött nyomtatóprofillal számítja át.
A [korábbi mérés](pdf-vector-fidelity-results-2026-12-14.hu.md) a javítás előtti állapot.

| Kimenet | Vektoros szerkezet | Geometria 144 dpi | Kiegészítő geometria 300 dpi |
| --- | --- | --- | --- |
| Chromium | 9/9 | 9/9, RGB-próbák is megfeleltek | — |
| Helyi Vivliostyle | 9/9 | 9/9, RGB-próbák is megfeleltek | — |
| PDF/X-4 | 9/9 | 8/9 | 9/9 |
| PDF/X-1a | 5/9 | 9/9 | 9/9 |

Ghostscript 10.05.1, `default_cmyk.icc` tesztprofil. A PDF/X-4 `mask-gradient`
esetében a halvány szélen a bináris előtér eltérése 144 dpi-n 2,0595%,
300 dpi-n 1,8220% volt **ugyanazon PDF-ben**. A fekete kör helyén lévő
kivágás mindkét esetben fehér. A szigorú 2%-os próba 144 dpi-n továbbra
is `fail`. PDF/X-1a-ban a 4., 5., 6. és 9. oldal átlátszóságát a feldolgozó
lapította; a 7. és 8. oldal színátmenete vektoros maradt.

A szokásos futtatás után az elkészült PDF változatlan bájtjain végezhető
külön ellenpróba. A második jelentés az alapmérést nem írja felül. A PDF
SHA-256 értékét egyeztesd a `report.json` megfelelő útvonalával. A geometria
eredménye a `geometry_status` mező; a nyomdai színhűség `unverified` marad.

```bash
out=test-results/pdf-vector-fidelity
python3 scripts/pdf-vector-fidelity/check_visual.py "$out/press-pdfx-4.pdf" \
  --manifest tests/fixtures/pdf-vector-fidelity/manifest.json \
  --references "$out/references" --colour-managed --dpi 300 \
  --output "$out/press-pdfx-4-300dpi.json"
```

## Eredmények, kilépési kód és CI

Alapértelmezett kimenet: `test-results/pdf-vector-fidelity/`.
Itt találhatók a tényleges PDF-ek, HTML-források, objektum- és képi jelentések,
a nyomdai jelentések, valamint az összesítő `report.json`.

- `pass`: az adott, név szerint megadott követelményeket ténylegesen megmértük.
- `fail`: egy mért tulajdonság ellentmond az elvárásnak.
- `unverified`: nincs elég bizonyíték, hiányzik egy függőség, vagy a kérdés
  kívül esik az ellenőrzés hatókörén.

A `npm run test:pdf-vector` **szigorú** kapu: bármely kért vektor/geometriai
`fail` vagy `unverified` hibás kilépést okoz. A közvetlen `run.ts` hívás
`--strict` nélkül is hibás kóddal tér vissza `fail` esetén; a nem igazolt
esetek ilyenkor a JSON-ban maradnak jelölve. A nyomdai ICC-színhűség külön
nem igazolt mező, nem része a vektor/geometriai siker állításának.

A kötelező **Press PDF and ink production** workflow futtatja a kontrollteszteket,
újragenerálja a referencia-kéziratot, és ellenőrzi a nyomdai mintákat és a
hosszú lapszám átadását. A tényleges SVG/PDF-vektorhűséghez indítsd kézzel a
**PDF vector fidelity diagnostic** (`press-vector-fidelity.yml`) workflow-t
a vizsgált commiton. A jelentések hiba esetén is feltöltődnek. Az ismert
konverterkorlátok továbbra is hibát okoznak a diagnosztikában, de annak
önálló futása nem váltja ki és nem írja felül az E02 kötelező nyomdai próbáját.
Nincs `continue-on-error` vagy utólagos „elfogadott raszteresedés” minősítés.

## A vizsgálat határai és a javított hibák

A referencia megfogta a nyomdai worker hiányos maszk-/erőforrás-bejárását és
a PDF-verzió elvesztését az előkészítés/oldaldoboz-normalizálás során. Ezeket
regressziós tesztek védik. A böngészős nyomtatási helper az externalizált
képeket most beágyazza, és megvárja a dekódolásukat a nyomtatás előtt.

A Chromium luminanciamaszkjainak raszteresedése és a Ghostscript
RGB→CMYK színátmenet-konverziója külön feldolgozókorlát. A
[Ghostscript 10.05.1 dokumentációja](https://ghostscript.readthedocs.io/en/gs10.05.1/VectorDevices.html)
leírja, hogy eltérő célszíntér esetén a shading képpé válhat. A teszt nem
kapcsolja ki a kért színkonverziót a vektorszámláló kedvéért.

A natív Windows/macOS/Android alkalmazás, a böngészők rendszerpárbeszédablakai,
a Firefox/Safari, a tényleges nyomdai RIP és a független PDF/X-validátor
külön ellenőrzést igényelnek. A helyi motor sikeres futása önmagában ezekre
nem bizonyíték.

A [2026. december 14-i mérési jelentés](pdf-vector-fidelity-results-2026-12-14.hu.md)
rögzíti a ténylegesen lefuttatott motorokat, a talált raszteresedéseket és
a javítások regressziós eredményeit.
