# PDF-vektorhűségi referencia-kézirat

Ez a kilencoldalas, szintetikus kézirat a [#1504-es fejlesztés](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1504)
és a [képszerkesztési útmutató](../../../docs/image-editing.hu.md) PDF-re vonatkozó
állításainak megismételhető vizsgálatához készült. A betűformákat és rajzelemeket
a Stúdió saját vektorszerkesztő függvényei módosítják. Az ellenőrzés az aktuális,
elfogadott grafikát várja a végleges PDF-ben.

A referencia nem tartalmaz valódi kéziratot, személyes adatot vagy kereskedelmi
betűtípusból másolt kontúrt. Minden ábra, az OpenType-font és a generátorkód
a tár MIT-licence alatt használható; a font mellett külön licencmásolat található.

## Megnyitás és előállítás

A `manuscript.omi` a Stúdióban megnyitható munkacsomag. A `manuscript.omi.json`
ugyanennek a hordozható JSON-változata. Mindkettő tartalmazza az eredeti SVG-ket,
az aktuális képeket, az elemszerkesztési állapotot, a beágyazott kiadványprofilt
és két, állapotlenyomattal ellátott revíziót. A kiadvány nézete szakaszonként
egy ábrát helyez el. Az ábrák mellett az **Elemek szerkesztése** és a
**Csomópontok** funkcióval lehet a mintákat tovább módosítani.

A tár gyökeréből, a zárolt Node-függőségek telepítése után:

```bash
node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs scripts/generate-pdf-vector-fixture.ts
```

Az utolsó argumentum egy másik kimeneti könyvtár is lehet. A generátor modulból
importálható: `generatePdfVectorFixture(outputDir?)` visszatérési értéke
`{ manuscript, manifest, assets, html, sources, pressSettings }`. A `sources`
három kulcsa `browser`, `local` és `press`. Az `assets` elemei a fájl relatív
útvonalát, az OMI-metaadatot és a tényleges bájtokat adják vissza.

A generátor a Stúdió saját hordozható JSON-ellenőrzőjét, SVG-feldolgozóját,
OMI-exportját és OMI-importellenőrzését is lefuttatja. A konténer létrehozási
idejét és a ZIP-időbélyegeket rögzített értékre állítja, majd ismét ellenőrzi
a konténert és a tagfájlok lenyomatait. A font `head` időbélyegeinek rögzítésekor
újraszámítja az OpenType-ellenőrzőösszegeket. A grafikai adatok nem kapnak
raszteres előképet vagy fonthelyettesítést.

## A három tényleges kiadványforrás

A HTML-fájlok a termékkód exportfüggvényeinek kimenetei. Az ábrákhoz nem készül
külön, a tényleges exportot helyettesítő tesztoldal.

| Fájl | A Stúdióban meghívott függvény | Mit bizonyít önmagában? |
| --- | --- | --- |
| `reference.html` | `buildPdfArtifactDocument(manuscript, profile, 'print', 'publication')` | A PDF-forrás az aktuális SVG nyomtatási másolatát ágyazza be. |
| `local-source.html` | `buildSelectedPdfSource(manuscript, profile, 'print', 'publication')` | A helyi PDF-feldolgozóhoz szánt tényleges kiadványforrás előállt. |
| `press-source.html` | `buildPressHtml(manuscript, profile, manifest.press_settings)` | A nyomdai feldolgozóhoz szánt tényleges kiadványforrás előállt. |

Az 5. és 9. oldalon csak a nyomtatási másolat használ átszámított alfamaszkot.
A képi ellenpróba továbbra is az eredeti `svg/` fájlokat rendereli, a hordozható
kéziratot és az eredeti ábrákat a PDF-átalakítás nem módosítja.

Egy előállított HTML-fájl önmagában egyik PDF-útvonal vektorhűségét sem
igazolja. A végleges PDF-et az adott feldolgozóval kell elkészíteni, majd
objektumszinten és kirenderelve ellenőrizni. A helyi és nyomdai HTML a nulla
kifutós, nyomdai jelek nélküli beállításoknál azonos lehet; a további PDF-lépések
eredményét ettől még külön kell mérni.

## Oldalankénti vizsgálatok

| Oldal | Eset | Szerkesztés és elvárt eredmény | PDF-beli bizonyíték |
| ---: | --- | --- | --- |
| 1 | `font-outlines` | Valódi, statikus OTF/CFF-fontból körvonalazott `OAO`; az első O jobb oldala kézzel módosítva; mindkét O belső nyílása megmarad. | Legalább 3 megfestett útvonal, görbék; nulla szövegkirajzolás és nulla raszteres képobjektum. |
| 2 | `bezier-curves` | Harmadfokú Bézier-görbe módosított fogantyúval, másodfokú Bézier-görbe és ellipszisív. | Megfestett görbeszakaszok, helyes mintapontok; az SVG Q/A szakaszai PDF-ben köbös görbék lehetnek. |
| 3 | `evenodd-clip` | Két azonos irányú alútvonalból álló vágógörbe; a belső ablak és a külső terület üres marad. | Tényleges vágási művelet és páros-páratlan szabály, raszteres képobjektum nélkül. |
| 4 | `alpha-mask` | Fekete maszk teljes, fél és nulla alfával. | Alkalmazott `/SMask`, a maszk tartalmában sem lehet raszteres képobjektum; a fekete szín alfa módban nem rejti el a grafikát. |
| 5 | `luminance-mask` | Fehér, szürke és fekete maszksáv: teljes, részleges és nulla láthatóság. | Alkalmazott `/SMask`, helyes sávok és színkeverés. |
| 6 | `group-opacity` | Átfedő piros és kék alakzat egy 50%-os csoportban. Az átfedés ugyanolyan kék, mint a jobb oldal. | Átlátszósági csoport és tényleges, nem egységnyi alfa; a gyermekenként tévesen alkalmazott alfa vizuálisan megbukik. |
| 7 | `linear-gradient` | Három megállós vörös-zöld-kék színátmenet. | Ténylegesen felhasznált 2-es típusú axiális `/Shading`. |
| 8 | `radial-gradient` | Fehérből kékbe tartó, középpontos sugárirányú színátmenet. | Ténylegesen felhasznált 3-as típusú radiális `/Shading`. |
| 9 | `mask-gradient` | Zöld-kék kitöltés fekete-fehér színátmenetes luminanciamaszk alatt; középen teljesen kivágott kör. | Színátmenet és alkalmazott lágy maszk együtt, a maszk alatti objektumokig végigkövetve. |

A teljes mintakészlet eredetileg tisztán vektoros. Ezért a `manifest.json`
minden esetben nulla raszteres képobjektumot követel, a maszkon belüli beágyazott
képeket is beleértve. Ha a feldolgozó egy effektust raszterizál, azt a teszt
vektorvesztésként jelzi akkor is, ha a nyomtatott kép hasonló marad.

## Geometria és célzott képpontpróbák

Mindegyik oldal A4, 210 × 297 mm. Az SVG `viewBox` értéke `0 0 600 720`;
az ábra a lap bal felső sarkától 25 mm-re jobbra és 52,5 mm-re lefelé kezdődik,
160 × 192 mm mérettel. Az `art_box_mm` mező sorrendje:
`[bal, felső, szélesség, magasság]`. A `visual_probes` koordinátái az SVG
rajzfelületéhez tartoznak, bal felső origóval.

Az oldalon szándékosan nincs látható cím, képaláírás, fejléc vagy lábléc:
egy másik szöveg vagy díszítőelem nem teljesítheti az ábra helyett a
geometriai ellenőrzést. A szakaszcímek és az alternatív szövegek a kéziratban
megmaradnak; az oldalszámhoz tartozó magyarázatot a fenti táblázat adja.

A mintapontok nem csak a kép általános hasonlóságát vizsgálják. Külön próba
van az O betűk üres belsejére, a módosított kontúr új területére, a módosított
Bézier-görbe közepére, a maszkok teljes/fél/üres részeire és az átlátszó
csoport átfedésére. Minden esetnek van elvárt színes pontja, így egy üres lap
nem minősülhet megfelelő referenciának.

A színpróbák sRGB-kompozitot várnak fehér háttéren, kis, külön rögzített
csatornánkénti toleranciával. Ezek a geometria és az alfa működésének
ellenőrzései. CMYK-konverzió után az RGB-számok közvetlen azonossága nem
helyettesít ICC-színhelyességi ellenőrzést; ott a színkezelt összehasonlítást
és a geometriai eredményt külön kell jelenteni.

## PDF belső objektumainak ellenőrzése

A teljes, valódi PDF-feldolgozókat meghívó tesztfuttató:

```bash
node --experimental-transform-types --import ./tests/register-ts-extension-loader.mjs \
  scripts/pdf-vector-fidelity/run.ts --strict
```

Az alapértelmezett kimenet a `test-results/pdf-vector-fidelity` könyvtár.
A `--output` kapcsoló más könyvtárat választ, a `--routes browser,local,press`
az ellenőrizendő útvonalakat adja meg. A `--include-pdfx1a` a lapítást igénylő
korábbi nyomdai formátumot is megméri; annak vektorvesztését a PDF/X-4
eredményeitől elkülönítve kell értelmezni.

A böngészőhöz a telepített Playwright Chromium vagy a
`PDF_VECTOR_BROWSER_EXECUTABLE` által megadott bináris szükséges. A helyi
útvonal a Stúdió tényleges Vivliostyle-feldolgozóját hívja; a nyomdai útvonal
a konfigurált ICC-profilt és a tényleges Ghostscript-lépést is megköveteli.
A futtató `--help` kimenete a környezeti változókat és a pontos hatókört
felsorolja. A nyomdai tesztfuttató saját, kifejezetten megadott
`PRINT_ICC_PRINTER_CMYK` profilja felülírhatja a referencia FOGRA51-célját:
ilyenkor kizárólag a jelentésben rögzített profilra szól az eredmény.

Egy elkészült PDF a tár gyökeréből vizsgálható:

```bash
python3 scripts/pdf-vector-fidelity/inspect_pdf.py output.pdf \
  --manifest tests/fixtures/pdf-vector-fidelity/manifest.json \
  --output output.objects.json --require-verified
```

Az ellenőrzőnek a kibontott tartalomfolyamot kell értelmeznie, beleértve a
Form XObjecteket, a ténylegesen hivatkozott árnyalásokat, átlátszósági
állapotokat és maszkokat. Egy nem használt `/Font`, `/Image`, `/Shading` vagy
`/SMask` erőforrásnév puszta jelenléte nem bizonyít sem megjelenést, sem hibát.
Ugyanígy egy lezáratlan és meg nem festett `m`/`c` útvonal sem elegendő.

A hiányzó feldolgozó, hiányzó PDF vagy nem értelmezhető konstrukció
**nem igazolt** eredmény. A megvizsgált, de a követelménynek ellentmondó PDF
**hibás**. **Megfelelt** csak a ténylegesen lefuttatott, teljesített vizsgálat
lehet. Az objektumvizsgálat mellett az önálló PDF-kirenderelés és a célzott
képpontpróbák eredményét is meg kell őrizni.

## Hatókör és megőrzött bizonyíték

- A font a #1504 meglévő böngészős tesztjének szintetikus A/O rajzából készült
  tényleges OpenType/CFF-fájl. A körvonalazást a termék
  `buildVectorFontOutlines` függvénye végzi; a node-editet a termék
  `applyVectorDocumentEdit` függvénye. Ez nem igazolja az összes telepített
  betűtípust, változó fontot, TrueType-hintinget, ligatúrát vagy összetett írást.
- A `*.source.svg` az eredeti, a `.svg` az aktuális kép. A manifest mindkettő
  SHA-256-lenyomatát és a végrehajtott szerkesztés leírását tartalmazza.
- A nyomdai referencia célja PDF/X-4, FOGRA51, nulla kifutó és nyomdai jel
  nélküli oldal. A végleges nyomdai PDF, az ICC-profil, a feldolgozó verziója
  és a független PDF/X-ellenőrzés külön bizonyítékot igényel. A forrásfájl
  beállítása önmagában nem jelent PDF/X-minősítést.
- A PDF/X-1a átlátszóságlapítását külön elvárásrendszerrel kell vizsgálni.
  A PDF/X-4 számára előírt megőrzött lágy maszk és alfa hiányát nem szabad
  változtatás nélkül PDF/X-1a-hibának tekinteni.
- A böngészős eredményhez a böngésző neve/verziója, a helyihez a tényleges
  helyi motor és verziója, a nyomdaihoz a teljes feldolgozás és a profil
  lenyomata szükséges. Egy Chromium-forrásnyomtatás nem igazolja más motorok
  vagy egy natív operációs rendszer nyomtató-illesztőprogramjának viselkedését.

Az aktuális futási jelentést a tesztfuttató külön kimenetként készíti. A
referencia állandó elvárásait nem szabad egy hibás kimenethez igazítva
automatikusan újratanítani.
